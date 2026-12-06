
# 站点温度插值与冷空气过程复核台

根据稀疏的离线温度采集生成带估计标准差的格网，并保留操作员可复查的站点证据。坐标使用同一投影平面及公里单位。海拔以米记录，温度使用摄氏度。合成验收只演示计算流程。

## 启动

使用 Node.js 22 或更新版本，按锁文件安装编译依赖。

    npm ci
    npm run build
    npm start

测试使用 npm test，端到端验收使用 npm run acceptance。编译后用 node dist/src/cli.js 调用各命令。

输入 JSON 有 id、stations、observations 和 grid。站点包含 id、x、y、elevation、zone 及代表观测方差的 noise。读数包含 station、time、temperature 以及可选 quality。quality 可为 normal、estimated、missing。无读数填 null，估测读数保留但使用较大观测方差。时间是精确到秒的 UTC 字符串。grid 包含 x、y、rows、columns、dx、dy，terrain 按行填写格点海拔，null 代表地形外。每个格点是从左下坐标和给定间距展开的采样位置。

模型 JSON 有 id、rangeKm、crossRangeKm、azimuthDegrees、sill、nugget、lapsePerKm、horizonKm、neighbors、minNeighbors 和 maxStdDev。方位角从 x 轴转向 y 轴。选择邻站按平面距离，使用方向相关的局部 Matérn 核。标准差表示对潜在温度的估计，留出核查另计测量方差。变化区间保守地相加两个时刻的边际标准差，不能当成已估计跨时刻协方差。色标由使用者根据实际业务选择。

## 操作

- surface 生成某时刻的格网，支持设置分块、因子缓存和文件输出。explain 显示单点的贡献、海拔校正和不确定性。
- coverage 检查邻站的角度覆盖，sensitivity 检查逐站移除后的变化，altitude 扫描海拔和给定校正范围。
- validate 可以留站或留整个站区，估测行不会用作核查真值。compare 以共同可比站点比较模型。calibrate 分离拟合与核查时刻，报告覆盖及区间尺度；不会改写模型。
- changes 和 timeline 对照同一配置下连续时刻，区分确认变化、可能变化、平静和无支持格。transect 读取路线拐点数组并显示连续有证据的温度梯度。surveillance 观察单站反复偏离，保留缺测和断点。
- coarse 先给同一对时刻的粗网格视图，refine 把所选区域细化到基础分辨率，compare-view 把当前分层视图与完整分辨率结果对照。见下节。
- variogram 给出方向距离箱中的原始半方差、噪声修正值及理论值。inventory 和 subset 可调查或另存所选采集。compare-surfaces 比较相同时刻不同配置和参与站点。
- save、list、show、crop、stats、contributors、audit 按编号管理报告。归档以内容地址保存经校验的格网，同一语义结果可重用。recover 仅在确认原写进程退出且全部报告可读后清理遗留写锁。

直接运行帮助可以查看命令选项。运行不读取网络数据。

## 粗网格与细化

大范围检查时不必先算满每个基础格。`coarse` 按 `--block` 把基础格分成粗块，粗块的温差、状态和可用覆盖都由块内真实基础格支持：`coverage` 是可用格除以地形内格，`outside`、`usable`、`unavailable` 与 `counts` 逐格统计，温差同时给出均值、最小值和最大值。地形外、缺测或只到可能降温的格子都保留在比例和范围里，块的均值不作为块内每格都已达标的证明。

粗块状态只用于可证明一致的块：所有地形内格都可用且同为确认降温（或升温）时为 `cooling`/`warming` 并带 `certain`；只有部分可证明或含可能变化时为 `possible-cooling`/`possible-warming`；数值不足时为 `unsupported`；同一块内出现两种方向时为 `mixed`；同方向但基础格分成互不相连的两块时为 `split`，不因平均变冷而画成一片。`split`、`mixed`、`unsupported`、`quiet` 都不进入粗区域。

粗区域由相邻且状态相同的粗块组成，但只有在共享边界两侧确有同族基础格相互接触时才连接，因此地形外的窄断带不会被块平均跨过。区域摘要给出块数、基础格数、可用格数、地形外格数、覆盖率、均值、极值和累积区间，`connection` 为 `confirmed` 或 `pending`，后者表示区域内仍有不能证明一致的块。

`refine` 读取 `coarse` 的输出，用 `--x --y --columns --rows` 选择区域，只计算并保存该区域覆盖到的粗块，返回本次取得的格数、新增与复用块数。已确认无关的粗块不重算；再次细化另一侧时复用已有块。细化后区域摘要按基础格重新连通：出现断带时边界和区域摘要随之更新，仍未细化的相邻粗块保留 `pending`。通过 `--input` 传入上一次的输出即可连续细化。

`compare-view` 在全部边界内而仍有未细化块时报告 `matchesFull` 为 `null`，表示结论仍开放；只有可细化块都已细化时才给出是否与完整 `changes` 的逐格状态、差值、区间、计数和区域一致。视图的 `resultHash` 只覆盖语义结果，不包含显示顺序或运行计数，所以先细左后细右与先细右后细左得到同一身份。`--input` 文件是普通 JSON，可存档和续用；对已编辑或与当前资料、模型、计算结果不一致的视图会拒绝续用。
