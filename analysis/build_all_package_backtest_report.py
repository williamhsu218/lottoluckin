from pathlib import Path

import nbformat as nbf


OUTPUT = Path(__file__).with_name("lottoluck_all_package_backtest_report.ipynb")

summary_rows = [
    ("标准1注", "random_v1", 6.2), ("标准1注", "coverage_uniform_v1", 6.6), ("标准1注", "coverage_weak_trend_v1", 7.5),
    ("标准5注", "random_v1", 32.7), ("标准5注", "coverage_uniform_v1", 33.0), ("标准5注", "coverage_weak_trend_v1", 29.0),
    ("18元套票", "random_v1", 42.6), ("18元套票", "coverage_uniform_v1", 46.8), ("18元套票", "coverage_weak_trend_v1", 43.8),
    ("28元套票", "random_v1", 44.9), ("28元套票", "coverage_uniform_v1", 54.1), ("28元套票", "coverage_weak_trend_v1", 51.9),
    ("58元套票", "random_v1", 48.5), ("58元套票", "coverage_uniform_v1", 57.0), ("58元套票", "coverage_weak_trend_v1", 53.8),
    ("88元套票", "random_v1", 48.8), ("88元套票", "coverage_uniform_v1", 53.4), ("88元套票", "coverage_weak_trend_v1", 55.0),
]

ci_rows = [
    ("标准1注", 0.9, -1.395, 3.195, 0.4, -1.748, 2.548),
    ("标准5注", -4.0, -8.087, 0.087, 0.3, -3.714, 4.314),
    ("18元套票", -3.0, -7.283, 1.283, 4.2, -0.097, 8.497),
    ("28元套票", -2.2, -6.600, 2.200, 9.2, 4.915, 13.485),
    ("58元套票", -3.2, -7.580, 1.180, 8.5, 4.223, 12.777),
    ("88元套票", 1.6, -2.731, 5.931, 4.6, 0.260, 8.940),
]

notebook = nbf.v4.new_notebook()
notebook["metadata"] = {
    "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
    "language_info": {"name": "python", "version": "3"},
}
notebook["cells"] = [
    nbf.v4.new_markdown_cell(
        """# LottoLuck 全票种 1,000 期回测报告

## 结论

- 正式策略采用 `coverage-any-prize-v2`：整票联合覆盖优先，历史开奖不参与概率加权。
- 历史 12/30/50 期只用于近期开奖号码防复制和诊断标签。
- 12% 弱趋势相对纯覆盖的所有 95% 置信区间都跨过 0，未证明稳定增益。
- 这是历史反事实回测，不代表未来中奖保证。"""
    ),
    nbf.v4.new_markdown_cell(
        """## 审计边界

- 远端运行 ID：`2d32fa7b-e3e0-426d-a39d-50fe3ac45307`
- 数据：公开历史快照 2,905 期；最新 1,000 期为目标期。
- 每个目标期只使用此前 50 期，无未来数据泄漏。
- 6 个票种 × 3 个策略 × 1,000 期 = 18,000 条逐期结果，已保存在远端 PostgreSQL。
- 本报告复现汇总展示；逐期事实以数据库 `backtest_outcomes` 为准。"""
    ),
    nbf.v4.new_code_cell(
        """import pandas as pd
import matplotlib.pyplot as plt

SUMMARY_ROWS = %r
CI_ROWS = %r

summary = pd.DataFrame(SUMMARY_ROWS, columns=["票种", "策略", "任意奖命中率_pct"])
ci = pd.DataFrame(CI_ROWS, columns=[
    "票种", "弱趋势相对纯覆盖_pp", "弱趋势_ci_low", "弱趋势_ci_high",
    "纯覆盖相对随机_pp", "纯覆盖_ci_low", "纯覆盖_ci_high",
])

assert len(summary) == 18
assert len(ci) == 6
summary""" % (summary_rows, ci_rows)
    ),
    nbf.v4.new_code_cell(
        """pivot = summary.pivot(index="票种", columns="策略", values="任意奖命中率_pct")
pivot = pivot[["random_v1", "coverage_uniform_v1", "coverage_weak_trend_v1"]]
pivot"""
    ),
    nbf.v4.new_code_cell(
        """ci.assign(
    弱趋势已证实增益=(ci["弱趋势_ci_low"] > 0),
    纯覆盖已证实增益=(ci["纯覆盖_ci_low"] > 0),
)"""
    ),
    nbf.v4.new_markdown_cell(
        """## 策略选择

`coverage-any-prize-v2` 不按本次单种子点估计给各票种配置不同冷热权重。原因是弱趋势的配对区间全部跨 0；标准 5 注还存在明显负向点估计。正式生成统一使用纯覆盖，同时保留近期历史防复制。标准 5 注的覆盖方向另有 50 固定种子、50,000 张票的回测支持。"""
    ),
]

nbf.write(notebook, OUTPUT)
print(OUTPUT)
