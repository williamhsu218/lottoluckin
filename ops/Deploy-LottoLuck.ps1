[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param(
    [string]$ProjectDirectory = '',
    [string]$EnvironmentFile = '.env.docker',
    [int]$HealthTimeoutSeconds = 180,
    [switch]$CleanupOnly,
    [string]$RollbackSource
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Resolve the default after script parameter binding on Windows PowerShell.
if ([string]::IsNullOrWhiteSpace($ProjectDirectory)) {
    $ProjectDirectory = Split-Path -Parent $PSScriptRoot
}

$Repository = 'lottoluck'
$ServiceName = 'lottoluck'
$ContainerName = 'lottoluck'
$LatestReference = 'lottoluck:latest'
$RollbackReference = 'lottoluck:rollback'

function Invoke-DockerCapture {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$DockerArguments
    )

    $output = @(& docker @DockerArguments 2>&1)
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        throw "docker $($DockerArguments -join ' ') failed with exit code ${exitCode}:`n$($output -join [Environment]::NewLine)"
    }

    return $output
}

function Invoke-DockerStream {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$DockerArguments
    )

    & docker @DockerArguments
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        throw "docker $($DockerArguments -join ' ') failed with exit code $exitCode."
    }
}

function Get-ImageId {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Reference,
        [switch]$AllowMissing
    )

    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $output = @(& docker image inspect --format '{{.Id}}' $Reference 2>$null)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    if ($exitCode -ne 0 -or $output.Count -eq 0) {
        if ($AllowMissing) {
            return $null
        }
        throw "Docker image '$Reference' does not exist."
    }

    return ([string]$output[0]).Trim()
}

function Get-ContainerState {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name
    )

    $output = @(Invoke-DockerCapture -DockerArguments @(
        'inspect',
        '--format',
        '{{.Image}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',
        $Name
    ))
    $parts = ([string]$output[0]).Trim() -split '\|', 3
    if ($parts.Count -ne 3) {
        throw "Unexpected docker inspect output for container '$Name'."
    }

    return [pscustomobject]@{
        ImageId = $parts[0]
        Status = $parts[1]
        Health = $parts[2]
    }
}

function Assert-HealthyContainer {
    param(
        [Parameter(Mandatory = $true)]
        [pscustomobject]$State,
        [Parameter(Mandatory = $true)]
        [string]$ExpectedImageId
    )

    if ($State.ImageId -ne $ExpectedImageId) {
        throw "Container '$ContainerName' uses $($State.ImageId), expected $ExpectedImageId."
    }
    if ($State.Status -ne 'running') {
        throw "Container '$ContainerName' is '$($State.Status)', expected 'running'."
    }
    if ($State.Health -notin @('healthy', 'none')) {
        throw "Container '$ContainerName' health is '$($State.Health)'."
    }
}

function Wait-ForHealthyContainer {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ExpectedImageId,
        [Parameter(Mandatory = $true)]
        [int]$TimeoutSeconds
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $lastState = $null
    $lastError = $null
    do {
        try {
            $lastState = Get-ContainerState -Name $ContainerName
            $lastError = $null
            if (
                $lastState.ImageId -eq $ExpectedImageId -and
                $lastState.Status -eq 'running' -and
                $lastState.Health -in @('healthy', 'none')
            ) {
                return $lastState
            }
        }
        catch {
            $lastError = $_.Exception.Message
        }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)

    if ($null -ne $lastState) {
        throw "Container '$ContainerName' did not become healthy within ${TimeoutSeconds}s. Last state: image=$($lastState.ImageId), status=$($lastState.Status), health=$($lastState.Health)."
    }
    throw "Container '$ContainerName' did not become healthy within ${TimeoutSeconds}s. Last error: $lastError"
}

function Get-RepositoryImageRows {
    $output = @(Invoke-DockerCapture -DockerArguments @(
        'image', 'ls', $Repository, '--no-trunc', '--format', '{{.Repository}}|{{.Tag}}|{{.ID}}'
    ))
    $rows = @()
    foreach ($line in $output) {
        $parts = ([string]$line).Trim() -split '\|', 3
        if ($parts.Count -ne 3 -or $parts[0] -ne $Repository -or $parts[1] -eq '<none>') {
            continue
        }
        $rows += [pscustomobject]@{
            Repository = $parts[0]
            Tag = $parts[1]
            ImageId = $parts[2]
            Reference = "$($parts[0]):$($parts[1])"
        }
    }
    return $rows
}

function Get-ContainerImageReferences {
    $containerIds = @(Invoke-DockerCapture -DockerArguments @('ps', '-aq'))
    $references = @()
    foreach ($containerId in $containerIds) {
        $trimmedId = ([string]$containerId).Trim()
        if ([string]::IsNullOrWhiteSpace($trimmedId)) {
            continue
        }
        $output = @(Invoke-DockerCapture -DockerArguments @(
            'inspect', '--format', '{{.Name}}|{{.Image}}|{{.State.Status}}', $trimmedId
        ))
        $parts = ([string]$output[0]).Trim() -split '\|', 3
        if ($parts.Count -eq 3) {
            $references += [pscustomobject]@{
                Name = $parts[0].TrimStart('/')
                ImageId = $parts[1]
                Status = $parts[2]
            }
        }
    }
    return $references
}

function Set-ImageReference {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ImageId,
        [Parameter(Mandatory = $true)]
        [string]$Reference
    )

    $existingId = Get-ImageId -Reference $Reference -AllowMissing
    if ($existingId -eq $ImageId) {
        return
    }
    if ($PSCmdlet.ShouldProcess($Reference, "Point tag at $ImageId")) {
        Invoke-DockerStream -DockerArguments @('image', 'tag', $ImageId, $Reference)
    }
}

function Remove-DanglingImageIfPresent {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ImageId
    )

    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $inspectOutput = @(& docker image inspect $ImageId 2>$null)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    if ($exitCode -ne 0 -or $inspectOutput.Count -eq 0) {
        return
    }

    $decoded = ($inspectOutput -join [Environment]::NewLine) | ConvertFrom-Json
    $metadata = @($decoded)[0]
    if ($null -eq $metadata -or $metadata.Id -ne $ImageId) {
        throw "Unexpected image metadata for '$ImageId'."
    }
    $tagsProperty = $metadata.PSObject.Properties['RepoTags']
    $repoTags = @()
    if ($null -ne $tagsProperty) {
        $repoTags = @($tagsProperty.Value | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) })
    }
    if ($repoTags.Count -ne 0) {
        return
    }
    if ($PSCmdlet.ShouldProcess($ImageId, 'Remove untagged stale LottoLuck image')) {
        Invoke-DockerStream -DockerArguments @('image', 'rm', $ImageId)
    }
}

function Invoke-LottoLuckImageRetention {
    param(
        [Parameter(Mandatory = $true)]
        [string]$CurrentImageId,
        [Parameter(Mandatory = $true)]
        [string]$RollbackImageId,
        [string[]]$AdditionalStaleImageIds = @()
    )

    if ($CurrentImageId -eq $RollbackImageId) {
        throw 'Current and rollback image IDs must be different.'
    }

    $initialRows = @(Get-RepositoryImageRows)
    $initialIds = @($initialRows.ImageId | Sort-Object -Unique)
    $staleIdCandidates = @($initialIds | Where-Object { $_ -notin @($CurrentImageId, $RollbackImageId) })
    $staleIdCandidates += @($AdditionalStaleImageIds | Where-Object {
        -not [string]::IsNullOrWhiteSpace([string]$_) -and
        $_ -notin @($CurrentImageId, $RollbackImageId)
    })
    $staleIds = @($staleIdCandidates | Sort-Object -Unique)
    $blockingReferences = @(Get-ContainerImageReferences | Where-Object { $_.ImageId -in $staleIds })
    if ($blockingReferences.Count -ne 0) {
        $details = $blockingReferences | ForEach-Object { "$($_.Name) ($($_.Status), $($_.ImageId))" }
        throw "Refusing to remove stale images still referenced by containers: $($details -join ', ')"
    }

    Set-ImageReference -ImageId $CurrentImageId -Reference $LatestReference
    Set-ImageReference -ImageId $RollbackImageId -Reference $RollbackReference

    $rows = @(Get-RepositoryImageRows)
    $removals = @($rows | Where-Object {
        -not (
            ($_.Reference -eq $LatestReference -and $_.ImageId -eq $CurrentImageId) -or
            ($_.Reference -eq $RollbackReference -and $_.ImageId -eq $RollbackImageId)
        )
    } | Sort-Object Reference -Unique)

    foreach ($row in $removals) {
        if ($PSCmdlet.ShouldProcess($row.Reference, "Remove stale LottoLuck tag for $($row.ImageId)")) {
            Invoke-DockerStream -DockerArguments @('image', 'rm', $row.Reference)
        }
    }

    foreach ($staleId in $staleIds) {
        Remove-DanglingImageIfPresent -ImageId $staleId
    }

    if ($WhatIfPreference) {
        Write-Host "Dry run: would retain $LatestReference ($CurrentImageId) and $RollbackReference ($RollbackImageId)."
        Write-Host "Dry run: would remove $($removals.Count) stale LottoLuck tags across $($staleIds.Count) stale image IDs."
        return
    }

    $finalRows = @(Get-RepositoryImageRows)
    $finalIds = @($finalRows.ImageId | Sort-Object -Unique)
    $expectedReferences = @($LatestReference, $RollbackReference)
    $actualReferences = @($finalRows.Reference | Sort-Object -Unique)
    $referenceDifferences = @(Compare-Object -ReferenceObject $expectedReferences -DifferenceObject $actualReferences)
    if (
        $finalRows.Count -ne 2 -or
        $finalIds.Count -ne 2 -or
        $referenceDifferences.Count -ne 0
    ) {
        throw "Image retention validation failed. Remaining references: $($actualReferences -join ', ')"
    }

    $currentState = Get-ContainerState -Name $ContainerName
    Assert-HealthyContainer -State $currentState -ExpectedImageId $CurrentImageId
    Write-Host "Retention complete: $LatestReference -> $CurrentImageId"
    Write-Host "Retention complete: $RollbackReference -> $RollbackImageId"
    Write-Host 'LottoLuck now has exactly 2 tags backed by 2 image IDs.'
}

if ($WhatIfPreference -and -not $CleanupOnly) {
    throw '-WhatIf is supported with -CleanupOnly. A deployment dry run would not produce a verifiable candidate image.'
}

$resolvedProjectDirectory = (Resolve-Path -LiteralPath $ProjectDirectory).Path
$composePath = Join-Path $resolvedProjectDirectory 'compose.yaml'
$environmentPath = Join-Path $resolvedProjectDirectory $EnvironmentFile
if (-not (Test-Path -LiteralPath $composePath -PathType Leaf)) {
    throw "Compose file not found: $composePath"
}
if (-not (Test-Path -LiteralPath $environmentPath -PathType Leaf)) {
    throw "Environment file not found: $environmentPath"
}

Invoke-DockerCapture -DockerArguments @('version', '--format', '{{.Server.Version}}') | Out-Null
$initialState = Get-ContainerState -Name $ContainerName
Assert-HealthyContainer -State $initialState -ExpectedImageId $initialState.ImageId
$preDeployImageId = $initialState.ImageId
$previousRollbackImageId = Get-ImageId -Reference $RollbackReference -AllowMissing

Push-Location -LiteralPath $resolvedProjectDirectory
try {
    if ($CleanupOnly) {
        $rollbackImageId = $previousRollbackImageId
        if (-not [string]::IsNullOrWhiteSpace($RollbackSource)) {
            $rollbackImageId = Get-ImageId -Reference $RollbackSource
        }
        if ([string]::IsNullOrWhiteSpace($rollbackImageId)) {
            throw "No rollback image is tagged. Pass -RollbackSource once, then future runs can use $RollbackReference."
        }
        Invoke-LottoLuckImageRetention -CurrentImageId $preDeployImageId -RollbackImageId $rollbackImageId
        return
    }

    $composeArguments = @('compose', '--env-file', $environmentPath, '-f', $composePath)
    # Docker's containerd store may stop resolving an untagged OCI index by ID
    # when a build moves :latest. Keep both recovery images named until retention.
    Set-ImageReference -ImageId $preDeployImageId -Reference "$Repository`:deploy-current"
    if (-not [string]::IsNullOrWhiteSpace($previousRollbackImageId)) {
        Set-ImageReference -ImageId $previousRollbackImageId -Reference "$Repository`:deploy-rollback"
    }
    Write-Host "Building $LatestReference from $resolvedProjectDirectory ..."
    Invoke-DockerStream -DockerArguments ($composeArguments + @('build', $ServiceName))
    $candidateImageId = Get-ImageId -Reference $LatestReference

    if ($candidateImageId -eq $preDeployImageId) {
        if ([string]::IsNullOrWhiteSpace($previousRollbackImageId)) {
            throw "Build produced the running image again, but $RollbackReference is missing. Supply a rollback source with -CleanupOnly first."
        }
        Write-Host 'Build reproduced the running image; no container switch is required.'
        Invoke-LottoLuckImageRetention -CurrentImageId $preDeployImageId -RollbackImageId $previousRollbackImageId
        return
    }

    Set-ImageReference -ImageId $preDeployImageId -Reference $RollbackReference
    try {
        Write-Host "Deploying candidate image $candidateImageId ..."
        Invoke-DockerStream -DockerArguments ($composeArguments + @('up', '-d', '--no-deps', $ServiceName))
        Wait-ForHealthyContainer -ExpectedImageId $candidateImageId -TimeoutSeconds $HealthTimeoutSeconds | Out-Null
    }
    catch {
        $deploymentError = $_.Exception.Message
        Write-Warning "Deployment failed; restoring the previous running image $preDeployImageId."
        try {
            Invoke-DockerStream -DockerArguments @('image', 'tag', $preDeployImageId, $LatestReference)
            Invoke-DockerStream -DockerArguments ($composeArguments + @('up', '-d', '--no-deps', $ServiceName))
            Wait-ForHealthyContainer -ExpectedImageId $preDeployImageId -TimeoutSeconds $HealthTimeoutSeconds | Out-Null

            if (-not [string]::IsNullOrWhiteSpace($previousRollbackImageId)) {
                Invoke-DockerStream -DockerArguments @('image', 'tag', $previousRollbackImageId, $RollbackReference)
            }
            else {
                Invoke-DockerStream -DockerArguments @('image', 'rm', $RollbackReference)
            }

            try {
                Remove-DanglingImageIfPresent -ImageId $candidateImageId
            }
            catch {
                Write-Warning "Previous image was restored, but failed candidate cleanup needs attention: $($_.Exception.Message)"
            }
        }
        catch {
            throw "Deployment failed and automatic rollback also failed. Deployment error: $deploymentError Rollback error: $($_.Exception.Message)"
        }
        throw "Deployment failed; the previous running image was restored. Original error: $deploymentError"
    }

    $deployedState = Get-ContainerState -Name $ContainerName
    Assert-HealthyContainer -State $deployedState -ExpectedImageId $candidateImageId
    # Moving the rollback tag makes the previously retained rollback image
    # dangling, so pass its ID explicitly instead of relying on repository tags.
    Invoke-LottoLuckImageRetention `
        -CurrentImageId $candidateImageId `
        -RollbackImageId $preDeployImageId `
        -AdditionalStaleImageIds @($previousRollbackImageId)
}
finally {
    Pop-Location
}
