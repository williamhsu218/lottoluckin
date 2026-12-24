import { OFFICIAL_PACKAGE_NOTICE_URL, PACKAGES, getPackageStandardLineCount, type PackageDef } from '../../../shared/lottery';
export function PackageSelector({ selectedPackage, onSelectPackage }: { selectedPackage: PackageDef; onSelectPackage: (p: PackageDef) => void }) {
  return <div className="config-field">
    <label htmlFor="workbench-package">投注结构</label>
    <select id="workbench-package" value={selectedPackage.id} onChange={e => onSelectPackage(PACKAGES.find(p => p.id === e.target.value)!)}>
      {PACKAGES.map(p => <option key={p.id} value={p.id}>{p.name} · ¥{p.price}</option>)}
    </select>
    <p>{selectedPackage.desc}</p>
    <p>折算 {getPackageStandardLineCount(selectedPackage)} 注 · 追加 ¥{selectedPackage.price + getPackageStandardLineCount(selectedPackage)}</p>
    <a href={OFFICIAL_PACKAGE_NOTICE_URL} target="_blank" rel="noopener noreferrer">官方套票公告</a>
  </div>;
}
