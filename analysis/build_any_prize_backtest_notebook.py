from pathlib import Path

import nbformat as nbf


OUTPUT = Path(__file__).with_name("lottoluck_any_prize_backtest.ipynb")

notebook = nbf.v4.new_notebook()
notebook["metadata"] = {
    "kernelspec": {
        "display_name": "Python 3",
        "language": "python",
        "name": "python3",
    },
    "language_info": {"name": "python", "version": "3"},
}

notebook["cells"] = [
    nbf.v4.new_markdown_cell(
        """# LottoLuck 标准 5 注“任意奖”覆盖回测

## tl;dr

- 回测目标是整张标准 5 注票是否至少有一注命中任意奖级，不是预测一等奖。
- 在最近 1,000 个连续开奖窗口、50 个固定随机种子下，最大化整票号码覆盖比当前两两重合约束基线表现更好。
- 历史趋势权重只在覆盖优化之后做弱排序；其增量需要用配对置信区间判断，不能只看点估计。
- 这是历史反事实模拟，不是线上 LLM 实购表现，也不是未来收益保证。"""
    ),
    nbf.v4.new_markdown_cell(
        """## Context & Methods

### Key Assumptions

- 当前常用票种按“标准 5 注·追加”处理；追加不改变号码，因此与普通标准 5 注共用同一命中结果。
- “任意奖”按项目 `src/shared/lottery.ts` 的 `getPrizeLevel()` 判定：后区命中 2 个，或后区命中 1 个且前区至少 2 个，或后区未命中且前区至少 3 个。
- 每个目标期只能读取此前开奖；使用最近 1,000 期作为目标窗口，前面的开奖仅用于历史特征。
- 每种策略运行 50 个固定随机种子，共生成 50,000 张标准 5 注票。

### Strategies

1. `当前约束基线`：均匀生成，满足当前服务端“两注前区重合不超过 2、后区不超过 1”的约束。
2. `当前50期频率`：复现本地回退的“最近 50 期频次 + 1”权重，再套用当前重合约束。
3. `最大覆盖`：整张票使用 25 个互异前区号码和 10 个互异后区号码，再拆成 5 注。
4. `趋势+最大覆盖`：先把 12/30/50 期平滑趋势变成弱权重，再在 25+10 最大覆盖约束内抽样。

比较重点是命中率绝对差异、相对变化和配对 95% 置信区间。"""
    ),
    nbf.v4.new_code_cell(
        """import json
import statistics
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

LATEST_TARGET_PERIODS = 1_000
REPLICATES = 50
BASE_SEED = 20_260_804
SNAPSHOT_PATH = Path("official_history_snapshot.json")"""
    ),
    nbf.v4.new_markdown_cell("## Data\n\n从公开开奖接口读取完整可用历史，按期号去重并从旧到新排序。"),
    nbf.v4.new_code_cell(
        """snapshot = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
raw_rows = snapshot["list"]

rows_by_period = {
    row["lotteryDrawNum"]: row
    for row in raw_rows
    if row.get("lotteryDrawNum") and row.get("lotteryDrawResult")
}

draws = []
for row in sorted(rows_by_period.values(), key=lambda item: int(item["lotteryDrawNum"])):
    values = [
        int(value)
        for value in row["lotteryDrawResult"].replace(",", " ").split()
        if value.isdigit()
    ]
    if len(values) >= 7:
        draws.append(
            {
                "period": row["lotteryDrawNum"],
                "date": row.get("lotteryDrawTime", ""),
                "front": tuple(values[:5]),
                "back": tuple(values[5:7]),
            }
        )

assert len(draws) > LATEST_TARGET_PERIODS + 50
assert len({item["period"] for item in draws}) == len(draws)
assert all(len(set(item["front"])) == 5 and len(set(item["back"])) == 2 for item in draws)

pd.DataFrame(
    [{
        "draw_count": len(draws),
        "first_period": draws[0]["period"],
        "first_date": draws[0]["date"],
        "last_period": draws[-1]["period"],
        "last_date": draws[-1]["date"],
    }]
)"""
    ),
    nbf.v4.new_markdown_cell("## Results\n\n实现四种策略，并按整张票的最高奖级计算是否命中任意奖。"),
    nbf.v4.new_code_cell(
        """def weighted_sample(maximum, count, weights, rng):
    available = list(range(1, maximum + 1))
    selected = []
    for _ in range(count):
        probabilities = np.array([weights[number] for number in available], dtype=float)
        probabilities /= probabilities.sum()
        index = int(rng.choice(len(available), p=probabilities))
        selected.append(available.pop(index))
    return tuple(sorted(selected))


def line_is_compatible(line, selected_lines):
    return all(
        len(set(line[0]) & set(existing[0])) <= 2
        and len(set(line[1]) & set(existing[1])) <= 1
        for existing in selected_lines
    )


def constrained_ticket(front_weights, back_weights, rng):
    selected = []
    while len(selected) < 5:
        line = (
            weighted_sample(35, 5, front_weights, rng),
            weighted_sample(12, 2, back_weights, rng),
        )
        if line not in selected and line_is_compatible(line, selected):
            selected.append(line)
    return selected


def maximum_coverage_ticket(front_weights, back_weights, rng):
    front_pool = list(weighted_sample(35, 25, front_weights, rng))
    back_pool = list(weighted_sample(12, 10, back_weights, rng))
    rng.shuffle(front_pool)
    rng.shuffle(back_pool)
    return [
        (
            tuple(sorted(front_pool[index * 5:(index + 1) * 5])),
            tuple(sorted(back_pool[index * 2:(index + 1) * 2])),
        )
        for index in range(5)
    ]


def get_prize_level(line, actual):
    front_hits = len(set(line[0]) & set(actual["front"]))
    back_hits = len(set(line[1]) & set(actual["back"]))
    if front_hits == 5 and back_hits == 2:
        return 1
    if front_hits == 5 and back_hits == 1:
        return 2
    if (front_hits == 5 and back_hits == 0) or (front_hits == 4 and back_hits == 2):
        return 3
    if front_hits == 4 and back_hits == 1:
        return 4
    if (front_hits == 3 and back_hits == 2) or (front_hits == 4 and back_hits == 0):
        return 5
    if (front_hits == 3 and back_hits == 1) or (front_hits == 2 and back_hits == 2):
        return 6
    if (
        (front_hits == 3 and back_hits == 0)
        or (front_hits == 2 and back_hits == 1)
        or (front_hits == 1 and back_hits == 2)
        or (front_hits == 0 and back_hits == 2)
    ):
        return 7
    return 0


def ticket_best_level(ticket, actual):
    levels = [get_prize_level(line, actual) for line in ticket]
    winning_levels = [level for level in levels if level > 0]
    return min(winning_levels) if winning_levels else 0


def current_frequency_weights(history):
    front = np.ones(36)
    back = np.ones(13)
    for item in history[-50:]:
        for number in item["front"]:
            front[number] += 1
        for number in item["back"]:
            back[number] += 1
    return front, back


def trend_weights(history):
    def side(maximum, draw_size, field):
        base_rate = draw_size / maximum
        log_score = np.zeros(maximum + 1)
        for window, coefficient in [(12, 0.5), (30, 0.3), (50, 0.2)]:
            sample = history[-window:]
            counts = np.zeros(maximum + 1)
            for item in sample:
                for number in item[field]:
                    counts[number] += 1
            # Ten-draw prior shrinks short-window noise toward the base inclusion rate.
            smoothed_rate = (counts + 10 * base_rate) / (len(sample) + 10)
            log_score += coefficient * np.log(np.maximum(smoothed_rate, 1e-9) / base_rate)
        raw_weight = np.exp(np.clip(log_score * 1.35, -1.2, 1.2))
        return 0.55 * np.ones(maximum + 1) + 0.45 * raw_weight

    return side(35, 5, "front"), side(12, 2, "back")"""
    ),
    nbf.v4.new_code_cell(
        """strategy_rows = []
target_start = len(draws) - LATEST_TARGET_PERIODS

for replicate in range(REPLICATES):
    rng = np.random.default_rng(BASE_SEED + replicate)
    for target_index in range(target_start, len(draws)):
        history = draws[:target_index]
        actual = draws[target_index]
        uniform_front = np.ones(36)
        uniform_back = np.ones(13)
        frequency_front, frequency_back = current_frequency_weights(history)
        weighted_front, weighted_back = trend_weights(history)

        tickets = {
            "当前约束基线": constrained_ticket(uniform_front, uniform_back, rng),
            "当前50期频率": constrained_ticket(frequency_front, frequency_back, rng),
            "最大覆盖": maximum_coverage_ticket(uniform_front, uniform_back, rng),
            "趋势+最大覆盖": maximum_coverage_ticket(weighted_front, weighted_back, rng),
        }

        for strategy, ticket in tickets.items():
            best_level = ticket_best_level(ticket, actual)
            strategy_rows.append(
                {
                    "replicate": replicate,
                    "target_index": target_index,
                    "period": actual["period"],
                    "strategy": strategy,
                    "won_any": int(best_level > 0),
                    "best_level": best_level,
                    "won_level_1_to_6": int(0 < best_level <= 6),
                }
            )

backtest = pd.DataFrame(strategy_rows)
summary = (
    backtest.groupby("strategy", as_index=False)
    .agg(
        tickets=("won_any", "size"),
        wins=("won_any", "sum"),
        any_prize_rate=("won_any", "mean"),
        level_1_to_6_rate=("won_level_1_to_6", "mean"),
    )
)
baseline_rate = float(summary.loc[summary["strategy"] == "当前约束基线", "any_prize_rate"].iloc[0])
summary["absolute_lift_pp"] = (summary["any_prize_rate"] - baseline_rate) * 100
summary["relative_lift"] = summary["any_prize_rate"] / baseline_rate - 1
summary.sort_values("any_prize_rate", ascending=False)"""
    ),
    nbf.v4.new_code_cell(
        """paired = backtest.pivot_table(
    index=["replicate", "target_index"],
    columns="strategy",
    values="won_any",
)

paired_rows = []
for strategy in ["当前50期频率", "最大覆盖", "趋势+最大覆盖"]:
    # Fifty seeds share the same real target draw. Average within target period,
    # then estimate uncertainty across the 1,000 independent target periods.
    period_differences = (
        paired[strategy] - paired["当前约束基线"]
    ).groupby("target_index").mean()
    mean_difference = period_differences.mean()
    standard_error = period_differences.std(ddof=1) / np.sqrt(len(period_differences))
    paired_rows.append(
        {
            "comparison": f"{strategy} - 当前约束基线",
            "absolute_lift_pp": mean_difference * 100,
            "ci95_low_pp": (mean_difference - 1.96 * standard_error) * 100,
            "ci95_high_pp": (mean_difference + 1.96 * standard_error) * 100,
        }
    )

trend_period_difference = (
    paired["趋势+最大覆盖"] - paired["最大覆盖"]
).groupby("target_index").mean()
trend_standard_error = trend_period_difference.std(ddof=1) / np.sqrt(len(trend_period_difference))
paired_rows.append(
    {
        "comparison": "趋势+最大覆盖 - 最大覆盖",
        "absolute_lift_pp": trend_period_difference.mean() * 100,
        "ci95_low_pp": (trend_period_difference.mean() - 1.96 * trend_standard_error) * 100,
        "ci95_high_pp": (trend_period_difference.mean() + 1.96 * trend_standard_error) * 100,
    }
)

paired_summary = pd.DataFrame(paired_rows)
paired_summary"""
    ),
    nbf.v4.new_code_cell(
        """plt.rcParams["font.sans-serif"] = ["PingFang SC", "Arial Unicode MS", "sans-serif"]
plt.rcParams["axes.unicode_minus"] = False
plot_data = summary.sort_values("any_prize_rate")
fig, ax = plt.subplots(figsize=(9, 4.8))
bars = ax.barh(plot_data["strategy"], plot_data["any_prize_rate"] * 100, color="#3B82F6")
ax.set_title("标准 5 注整票任意奖命中率回测")
ax.set_xlabel("至少命中一次任意奖的票占比（%）")
ax.set_xlim(0, max(plot_data["any_prize_rate"] * 100) * 1.16)
ax.grid(axis="x", color="#D1D5DB", linewidth=0.8, alpha=0.7)
ax.set_axisbelow(True)
for bar, value in zip(bars, plot_data["any_prize_rate"] * 100):
    ax.text(value + 0.2, bar.get_y() + bar.get_height() / 2, f"{value:.2f}%", va="center")
plt.tight_layout()
plt.show()"""
    ),
    nbf.v4.new_markdown_cell(
        """## Takeaways

- 如果产品目标是“标准 5 注至少中一次任意奖”，第一优先级应是整票联合覆盖：前区尽量覆盖 25 个不同号码、后区尽量覆盖 10 个不同号码，而不是只保证任意两注重合不超限。
- 当前 50 期频率权重和 12/30/50 期趋势权重必须通过样本外配对置信区间；若区间包含 0，就只能保留为受控探索权重，不能称为提升。
- 生产实现应把 `getPrizeLevel()` 直接放进候选组合评分：先展开套票为标准组合，再最大化模拟情景中“至少一注中奖”的联合覆盖。
- 需要分别回测每种套票，因为复式票的标准组合高度相关；标准 5 注的最大覆盖结论不能直接套用到 18/28/58/88 元套票。
- 主要护栏是 1—6 等奖命中率和每元回报，防止为了增加七等奖次数而牺牲更高奖级覆盖。"""
    ),
]

nbf.write(notebook, OUTPUT)
print(OUTPUT)
