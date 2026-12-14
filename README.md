# ZXHN F7005MV3 免拆机刷机 + ImmortalWrt（PassWall / USB 无线 / 随身WiFi）

中兴 **ZXHN F7005MV3**（ZX279133，2×Cortex-A53 @1.0GHz，512MB RAM，**无内置 WiFi、无语音**）的免拆机刷机方案与自编译固件。本仓库同时是**给 AI / 脚本执行的操作手册**：下面的命令、偏移、判据都来自实机验证，按顺序做即可，不需要额外推断。

| 项目 | 值 |
| --- | --- |
| 固件 | ImmortalWrt 25.12-SNAPSHOT，内核 **7.3.7**（ZWRT 树 `fxfall/ZWRT`，target `zte/zx279133`） |
| 包管理 | **apk**（不是 opkg）；社区 target 在线包源 404，**设备上装不了任何内核模块**，缺什么只能重编固件 |
| 默认地址 | LAN `http://192.168.1.1`（**root 默认无密码**，首次登录 LuCI 会让你设） |
| bootweb | `http://192.168.9.1`（电脑需手工设 `192.168.9.2/24`，无 DHCP） |
| NAND 布局（5 分区） | `u-boot 3M@0x0`（env @0x280000）、`others 2M@0x300000`、`parameter tags 2M@0x500000`、`kernel 16M@0x700000`、`ubi 233M@0x1700000` |
| 已集成 | **有线口 WAN/LAN 盲插**、PassWall + PassWall2（TPROXY）、xray-core 26.7.28 + sing-box、USB 无线网卡驱动（RT3573 / AIC8800D80）、随身WiFi RNDIS 修复、手机 USB 共享、中文界面 |

---

## 0. 本次新增：有线口 WAN/LAN 盲插（类似小米 AX3000T）

**lan1~lan4 任意一个口接上级路由器都会自动变成 WAN，其余口自动归 LAN；网线换口时自动跟随。**

实现：`/usr/sbin/port-blind` 守护进程（procd 服务 `port-blind`，START=97）+ `/etc/config/portblind`。

工作方式：

1. 平时只读 `/sys/class/net/lanN/carrier` 快照，**不摘口、不干扰 LAN**；
2. 检测到某个口 carrier 0→1（刚插线）→ 立刻把它提成 `network.wan.device`，其余口写回 `network.@device[0].ports`，`ubus call network reload` 后点名 `network.interface.wan up`，探测到上游即定型（判据见下表：DHCP 拿到地址 / PPPoE 拨通 / 静态地址且网关可达）；
3. WAN 掉线超过 `down_grace` 秒 → 按 `wan_port`（上次成功的口）优先，依次把有载体的口提成 WAN 试探，谁探测到上游谁当 WAN；
4. 所有口都没有上游 → 四口全部归 LAN 且 `network.wan.auto=0`（等价纯交换/AP 模式）。此时不受扫描限速：只要配置自相矛盾（WAN 口同时出现在 br-lan 列表里）或 WAN 口没载体，就立刻重扫纠偏。

**关键实现约束（改这块代码前务必读）**：成员关系只能通过 UCI + netifd 修改。早期版本用 `ip link set ... master/nomaster` 手工摘口，会和 netifd 的桥成员记账打架，实测把 WAN 口留在了 br-lan 里——上级路由器两根线同时接进来就直接广播风暴。现在全部交给 netifd，插线到定型实测 1~4 秒。

参与范围：

| 接口 | 参与盲插 |
| --- | --- |
| lan1 ~ lan4 | ✅ |
| `phyN-ap0`（USB 无线网卡 AP） | ❌ 始终留在 br-lan |
| `wanusb`（随身WiFi / 手机 USB 共享，metric 30） | ❌ 独立兜底出口 |
| `pon`（GPON） | ❌ |

上游类型自适应（看 `network.wan.proto`，盲插**不会**改你的协议、账号、密码）：

| WAN 协议 | 判定“这个口有上游”的依据 | 探测窗口 |
| --- | --- | --- |
| `dhcp`（出厂默认） | netifd 状态 `up` 且拿到 IPv4 | `probe_timeout` |
| `ppp`（PPPoE 拨号） | 拨通并拿到 IPv4 | `probe_timeout + ppp_extra`（默认 40s，见下） |
| `static`（静态 IP） | 有地址**且**配置的网关 ping 得通（静态地址本身不能证明有上游） | `probe_timeout` |
| `none` | 接口 up 即可 | `probe_timeout` |

PPPoE 额外做了两件事：

- **区分“这个口没有 PPPoE 服务器”和“服务器在但账号被拒”**，判据来自 pppd 日志：
  `Timeout waiting for PADO packets` → 换下一个口，不用等满窗口；
  `PAP/CHAP authentication failed` → 说明**这个口就是上游口**，只是账号/密码不对，于是把它钉住
  （`/tmp/port-blind.pin`）停止轮拨，改完账号 `uci commit network && /etc/init.d/port-blind restart` 即可。
  没有这一步的话，密码写错会让守护进程每轮把四个口各重拨一遍（每次几十秒），反复闪断。
- 固件已带 `kmod-pppoe` + `ppp` + `ppp-mod-pppoe`（`/usr/lib/pppd/2.5.2/pppoe.so`）+ `/lib/netifd/proto/ppp.sh`
  + `luci-proto-ppp`，在 LuCI「网络 → 接口 → WAN」把协议改成 PPPoE 填账号即可，插哪个 lan 口都能拨。
  注意：这台机没有 `pppoe-discovery`/`pbs` 这类发现工具，所以无法“先抓 PADI 再决定试哪个口”，只能顺序试拨。

实机量过的 PPPoE 时间线（2026-12-15，在没有 PPPoE 服务器的口上直接跑
`pppd nodetach debug plugin /usr/lib/pppd/2.5.2/pppoe.so nic-lan4 …`）：
`01:56:24` 起 pppd → PADI 在 0/5/15/25 秒各发一次 → **第 35 秒** syslog 才出现
`Timeout waiting for PADO packets` + `Unable to complete PPPoE Discovery phase 1` → `Exit.`。
这就是 `ppp_extra` 默认给到 30 秒的原因；窗口比 35 秒短就只能白等满窗口，拿不到提前返回。
另外这台机上 `wan` 用 DHCP 正常工作的同时，在同一个口上另起一个 pppd 拨号不会打断它（拨完自动退出）。

“账号被拒”这条分支的判据是 pppd 2.5.2 的固定文案（`PAP authentication failed` /
`CHAP authentication failure` / `login incorrect`），本机没有可用的 PPPoE 服务器，
**没有实测过真实 AC 的拒绝报文**；最坏情况是识别不出来、退回“这个口无上游”继续换口，
不会把网络搞坏。真机遇到时看 `logread | grep pppd` 即可确认。

开关与调参：

```bash
uci set portblind.global.enabled='0'          # 完全关闭
uci set portblind.global.mode='manual'        # 暂停自动改角色，按现有 network 配置跑
uci set portblind.global.probe_timeout='12'   # 单个口等 DHCP 的秒数
uci set portblind.global.ppp_extra='15'       # PPPoE 在 probe_timeout 之外追加的秒数
uci set portblind.global.down_grace='8'       # WAN 掉线多久后开始扫描
uci set portblind.global.rescan_interval='300'# 无上游时两次全量扫描的最小间隔
uci commit portblind && /etc/init.d/port-blind restart

/usr/sbin/port-blind status     # 一眼看全：协议/窗口/wan口/健康/钉住的口/br-lan实际成员/carrier
logread | grep port-blind      # 或 cat /tmp/port-blind.log
uci show portblind             # 看当前认定的 wan_port
rm -f /tmp/port-blind.pin      # 解除“账号被拒”的钉住状态
```

实测验收：把上级路由器网线在 lan1 / lan3 / lan4 之间来回拔插，日志依次出现
`检测到新插入的有线口：lanX` → `尝试 lanX 作为 WAN` → `WAN 口 = lanX，其余归 LAN`，
`br-lan` 成员与 UCI 始终一致，LAN 侧客户端（含手机）不断网，conntrack 出现 `ASSURED/ESTABLISHED`。

---

## 1. 先判断你在哪种状态（决策树）

```
ssh root@192.168.1.1 能登录，且 uname -r = 7.3.x？
├─ 是 → 已刷过本项目固件 → 走【路径 A：sysupgrade 升级】（最常用，免拆、免改电脑 IP）
└─ 否
   ├─ 原厂固件，telnet 可用（root / Zte521）→ 走【路径 B：bootstrap 安装 bootweb】→ 再走【路径 C】
   ├─ 已有 bootweb（上电按 Reset 能进 192.168.9.1）→ 直接走【路径 C】
   └─ 都不通（刷坏 / 无 telnet）→ 走【路径 D：TTL + U-Boot + TFTP 兜底】
```

判断是否已装 bootweb：设备上电时**按住 Reset 3~4 秒**，电脑设 `192.168.9.2/24` 后能打开 `http://192.168.9.1` 就说明已装。

---

## 2. Release 资产清单

每个 Release 的 tag 形如 `2026.12.09-0549`，标题 `vYYYY-M-D`。

| 文件 | 用途 |
| --- | --- |
| `immortalwrt-zte-zx279133-zte_f7005mv3-squashfs-sysupgrade.bin` | **日常刷机包**。路径 A（设备端 `sysupgrade`）和路径 C（bootweb 上传）都用它 |
| `immortalwrt-zte-zx279133-zte_f7005mv3-initramfs.itb` | 救砖用 initramfs，走 U-Boot `tftpboot` 启动后再 `sysupgrade` |
| `immortalwrt-zte-zx279133-zte_f7005mv3-targz-rootfs.tar.gz` | 根文件系统（排查“某个文件在不在镜像里”时解压对照，不直接刷） |
| `sha256sums` | 全部产物的 sha256，**刷之前必须核对** |
| `immortalwrt-zte-zx279133.manifest` | 包清单（确认驱动/软件包是否编进去） |
| `config.buildinfo` | 该次构建的完整 `.config`（对应仓库 `zte.config` 展开结果） |
| `flash-script-25.zip` | **刷机工具包**（bootweb 镜像 + bootstrap/kexec/telnet 脚本 + TFTP 服务），路径 B/C/D 需要；sha256 `db49c8675dafab560bf69f694826265727f2d04811a40971da5222afba068eeb` |

`flash-script-25.zip` 解压后关键内容：

| 文件 | 作用 |
| --- | --- |
| `flash-script/bootweb-f7005-ubi.img` | bootweb 镜像（136,384 B，sha256 `400315cb…a76db07`，CRC32 `0x72ebdb2a`），写入 `others` 尾部 `0x4C0000..0x500000` |
| `flash-script/f7005_menu.py` | **一次性 bootstrap 主入口**（自检 → 备份 → 写 bootweb → 写 env → 重启进 bootweb） |
| `flash-script/f7005_env.py` | U-Boot env 解析/写入（`show` / `set-bootcmd --bootstrap`） |
| `flash-script/f7005_mtdrw.py` | 分区与偏移探测、按 label 读写（`probe`） |
| `flash-script/f7005_kexec.py` | OpenWrt **5 分区**（无 `whole flash`）时用 `kexec-kit/Image-diag` 临时内核把 mtd0/mtd1 变可写 |
| `flash-script/zteonu_telnet.py` | 原厂 telnet 未开启时开启 telnet |
| `flash-script/kexec-kit/` | kexec 加载器、`Image-diag`（7.3.6 诊断内核，忽略 DTB 的 `read-only`）、initramfs 模板、`sha256sums-kit` |
| `flash-script/tftp_server.py` | 路径 D 的 TFTP 服务 |

---

## 3. 路径 A：已刷本项目固件 → sysupgrade 升级

**不需要**改电脑 IP、不需要按 Reset、不需要 TFTP。

```bash
# 0) 核对镜像（PC 上）
sha256sum immortalwrt-zte-zx279133-zte_f7005mv3-squashfs-sysupgrade.bin   # 必须等于 Release 里 sha256sums 的值

# 1) 上传到设备 /tmp（设备无 sftp-server，scp 必须 -O；管道法最稳）
cat immortalwrt-zte-zx279133-zte_f7005mv3-squashfs-sysupgrade.bin \
  | ssh root@192.168.1.1 'cat > /tmp/fw.bin; ls -l /tmp/fw.bin; sha256sum /tmp/fw.bin'

# 2) 只校验不写（必须输出 verifying ... 且 exit=0）
ssh root@192.168.1.1 'sysupgrade -T /tmp/fw.bin; echo exit=$?'

# 3) 刷写
#    保留配置：不带 -n（升级首选）
#    全新干净：带 -n（会清掉 /etc/config，root 密码回到无密码，需重设）
ssh root@192.168.1.1 'sysupgrade -n /tmp/fw.bin'
```

- 第 3 步会打印 `upgrade: Commencing upgrade. Closing all shell sessions.` 随后 `Connection failed` —— **这是正常现象**，不是失败。
- 设备约 40 秒后回来；`/tmp` 是 tmpfs（202MB），放 65MB 镜像没问题。
- 等待恢复（不要写死 sleep，轮询更快）：

```bash
for i in $(seq 1 30); do
  ssh -o ConnectTimeout=4 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
      root@192.168.1.1 'uname -r' && break
  sleep 10
done
```

- 设备侧 `nand_do_upgrade` 由 `/lib/upgrade/platform.sh` 按机型选择，无需手工指定分区。

---

## 4. 路径 B：原厂固件 → 一次性安装 bootweb

> 这一步会写 NAND 的 `others` 尾部与 U-Boot env。**写之前必须做全片备份**，写坏只能 TTL 救砖。
> 主机侧只需 Python 3.8+，Windows 也能跑（cpio 打包已内置）。

```bash
unzip flash-script-25.zip && cd flash-script

# 1) 先确认分区/偏移与设备指纹（只读，安全）
python3 f7005_mtdrw.py probe
python3 f7005_env.py show

# 2) 跑 bootstrap 菜单（transport 选 telnet；OpenWrt 环境选 ssh）
python3 f7005_menu.py
```

菜单内部会依次做（AI 可照此逐步手工执行）：

1. 自检：`/proc/mtd`、`whole flash` 是否可写、`others` 尾部 `0x4C0000..0x500000` 是否全 `0xFF`（`BLANK_MD5` 比对）、U-Boot 指纹；
2. 备份 env 与 `u-boot` 前 3MiB（存到 `back/`）；
3. 上传 `bootweb-f7005-ubi.img`，擦 `0x4C0000 0x40000` → 写入 → 回读比 md5；
4. 写 env：`bootcmd` = bootweb-first + kernel + `zxboot` 兜底，并写 `bootweb` 变量；
5. 重启，按住 Reset 进 bootweb。

关键约束（脚本已实现，手工做时别绕）：

- **设备指纹逐机绑定**：bootweb 内置 flash `0x0..0x20000` 的 SHA256 白名单（已知 N19 `becab8d8baae720bfd80600863f9272bf2431632aa5245935bc27df861539ae0`、N22 `8b8a9c40d6a3834b01900cb551d4c5194e27b226f6a9fb6ed9dee474ae7b4940`）。指纹不匹配时 bootweb 服务不启动，菜单会拦截；自绘镜像用环境变量 `F7005_BASE_SHA256` 覆盖。
- **OpenWrt 5 分区没有 `whole flash`**：第 3 步自动改走 `f7005_kexec.py`，用 `kexec-kit/Image-diag` 在内存里临时把 mtd0/mtd1 变可写，写完自动重启回原系统，**不需要先升级到 6 分区**，也不掉电变砖。
- 写 NAND / 写 env 前必须人工输入 `YES`。

---

## 5. 路径 C：bootweb HTTP 刷入（首次安装或救砖后）

bootweb 只能写 `kernel 0x700000(16MiB)` + `ubi 0x1700000(233MiB)`，**不动 u-boot / env / others / parameter tags**。写 root 会整段擦 233MiB UBI，等价恢复出厂。

```bash
# 电脑侧
sudo ip addr add 192.168.9.2/24 dev <你的网卡>      # Windows: netsh interface ip set address ... static 192.168.9.2 255.255.255.0

# 设备上电时按住 Reset 3~4 秒，然后：
curl -s http://192.168.9.1/api/state                  # 取 token / layout / can_confirm
```

**最省事的做法：直接用浏览器打开 `http://192.168.9.1`，选择 `sysupgrade.bin` 上传 → 确认 → 等待写入完成 → 重启。**

若要脚本化，HTTP 约定（务必照做，否则 bootweb 拒收）：

1. `GET /api/state` → 拿 `token`、`layout`（应为 `f7005`）、`can_confirm`（应为 `true`）；
2. `POST /api/upload`，请求头带 `X-Bootweb-Token`，body 是整包，**必须有单一 `Content-Length`**，禁用 `Expect: 100-continue` 与 chunked；
3. 状态变 `ready` 后 `POST /api/confirm`，body 严格为 `<id>\n<sha256>\n`；
4. 轮询 `/api/state` 直到 `success`（F7005 写入顺序是 `rootfs.ubi → kernel`）；
5. `POST /api/reboot`，把电脑 IP 切回 `192.168.1.x` 验收。

---

## 6. 路径 D：TTL + U-Boot + TFTP（刷坏兜底）

1. 接 TTL（115200 8N1），上电进 U-Boot 控制台；
2. 改 `bootcmd` / `mtdparts`，用 `tftp_server.py` 提供 `immortalwrt-zte-zx279133-zte_f7005mv3-initramfs.itb`；
3. `tftpboot` 加载后 `bootm` 进入 initramfs，再 `sysupgrade <固件>`；
4. 需要恢复原厂时，用你**自己的**全片备份（256MiB）按分区回写。

bootweb 手启（env 被写坏时）：`nand read 0x93000000 0x4c0000 0x40000; bootm 0x93000000 serve`

---

## 7. 刷完必须验收（AI 请逐条打勾）

```bash
ssh root@192.168.1.1 '
uname -r
ls /lib/modules/$(uname -r)/ | grep -E "nft_tproxy|nft_socket|nft_nat|rt2800usb|aic8800|rndis_host" | tr "\n" " "; echo
ls /etc/init.d | grep passwall
cat /sys/module/rndis_host/parameters/rx_agg_kib
uci -q get firewall.@defaults[0].fullcone; uci -q get firewall.@defaults[0].flow_offloading_hw
ls /etc/hotplug.d/usb/40-aic8800 /usr/sbin/aic8800-switch /usr/sbin/usbwifi-normalize /etc/usb-mode-aic.json
ls /www/luci-static/resources/view/wifistick/index.json 2>/dev/null; ls /www/luci-static/resources/view/wifistick/index.js
'
```

期望：内核 7.3.7；模块齐全；`rx_agg_kib=64`；`fullcone=0`、`flow_offloading_hw=0`；热插拔脚本与随身WiFi 页面文件都在。

功能验收（需要真硬件）：

- 插 AIC8800D80 网卡 → `logread | grep aic8800` 应出现 `已切到 8d80` → `已在用户态重新下发固件`，`iw phy` 出现 phy，`iw dev` 出现 `phyN-ap0`；
- 插随身WiFi（`19d2:0581`）→ `dmesg | grep rndis_host` 出现 `ZTE RNDIS device (RX aggregation)`，`ubus call network.interface.wanusb status` 为 `up`，默认路由 `via 192.168.0.1 dev eth0 metric 30`；
- LuCI「网络 → 随身WiFi」页面能打开并显示状态、能改 `rx_agg_kib`。

---

## 8. 已知坑（**必须遵守，都是实机踩出来的**）

1. **`flow_offloading_hw` 必须为 0**。ZTE 靶机默认 `1`，会把 WiFi 客户端的转发流卸进 NPU 硬件流表，回包送不回来 → 症状是“**网线能上网、WiFi 连光猫本机都超时**”，而关联/DHCP/信号/ARP/ICMP 全都正常。极易误判成无线网卡驱动问题。本仓库用 `files/etc/uci-defaults/99-fw-fullcone` 关掉它。
2. **`fullcone` 必须为 0**。默认 `1` 时 fw4 生成的 `srcnat_wan` 只有 `meta nfproto ipv4 fullcone`、**没有 masquerade** → 路由器自己能上网、客户端连接全卡在 `SYN_SENT/UNREPLIED`。
3. **AIC8800D80 网卡出厂是 USB 存储模式**（`a69c:5721 "Aic MSC"`），必须发一次 SCSI 弹出才变无线设备；经无外接供电 HUB 接入时首次 SCSI 扫描常失败（没有 `/dev/sd*`），需要**先复位端口**（`echo 0/1 > <dev>/authorized`）。
4. **`aic_load_fw` 用 `filp_open()` 读固件**，热插拔时跑在 kworker 上下文（根目录不是 overlay）会 `file failed to open` → 必须在**用户态进程**里 `unbind`+`bind` 同一接口。以上 3、4 由 `files/etc/hotplug.d/usb/40-aic8800` + `files/usr/sbin/aic8800-switch` 自动处理。
5. **无线信道不要留 Auto**。这张卡上 hostapd 的 ACS 会选到 **channel 14**（2.4G）或 DFS 信道（如 100），前者直接 `No rates remaining in supported/basic rate sets` → AP-DISABLED，后者手机扫不到。固定 `band=5g channel=36 htmode=HE80`（或 2.4G 的 1/6/11）。
6. **换口/重插后配置会“变成另一套”**：wifi-scripts 按 **USB 路径**建 radio，路径一变就新增一段并塞默认开放 AP，你改过的 SSID/密码留在旧段落；且 netifd 会记住旧的 `phyN-ap0` 名，`wifi reload` 不生效，必须 `ubus call network.wireless down` + `up`。由 `files/usr/sbin/usbwifi-normalize` + `files/etc/hotplug.d/ieee80211/11-usbwifi` 自动收敛。
7. **PassWall 只能用 TPROXY**：在跑固件缺 `nft_tproxy` 时装包无解，必须重编（本仓库已开 `Nftables_Transparent_Proxy` + `kmod-nft-*`）。
8. **xray-core 固定 26.7.28**：≥26.9 要求 Go 1.27，而 ZWRT 树是 Go 1.26.11。
9. **不要开 Shadowsocks-Rust**：aarch64 默认选它会导致 host 侧下载 LLVM 404 编译失败。
10. **镜像尺寸**：加 PassWall 后 rootfs ≈70MB，其它 ZXIC 机型槽位装不下，构建只保留 `zte_f7005mv3` 设备。
11. **设备 busybox 缺工具**：没有 `wget`（用 `/bin/curl`）、没有 `stat`/`arping`/`head`；`scp` 必须加 `-O`（设备无 sftp-server），或直接用 `cat 文件 | ssh root@IP 'cat > 路径'`。
12. **SSH 提示 `REMOTE HOST IDENTIFICATION HAS CHANGED`** 是重刷后 host key 变了，属正常，加 `-o UserKnownHostsFile=/dev/null` 即可。
13. **下载 Release 大文件**：单流会掉到 ~20KB/s 甚至卡死；分 6 段 `curl -L -r a-b` 并行 + 缺哪段补哪段可到 ~700KB/s。裸 URL 必须 `-L`。
14. **GitHub 从国内链路常不可达**：`git push` 无法绑定源地址时，改用 `api.github.com` 的 blobs/trees/commits/refs 提交（删除条目也必须带 `mode`，否则 422）。Release 资产上传走 `uploads.github.com`，同样要挑一条能出网的网卡。
15. **改 br-lan 成员只能用 UCI + netifd**：手工 `ip link set <口> master/nomaster` 会和 netifd 的成员记账打架，出现“WAN 口仍在 br-lan 里”的状态，两根线同时接上级路由器就是广播风暴。
16. **ash 的坑**：被调函数里不加 `local` 的循环变量会写回调用方的同名局部变量（实测把探测的网口名改成了 `/sys/class/net/br-lan/brif/phy0-ap0`，探测直接失效）。所有 helper 的循环变量必须 `local`。另外 `$((date +%s))` 是**算术式**（会报 arithmetic syntax error），要写 `$(date +%s)`。
17. **`logread` 是环形缓冲**：实测本机饱和在 1268 行，之后每写一行就挤掉最旧一行，总行数不再增长。所以“先记行数、再看新增”这种基线法在缓冲饱和后只会拿到最后一行，判定必然漏。要按时间切片就用唯一标记行（`logger -t port-blind "pbprobe-<ts>-<seq>"` + `awk 'index($0,m){f=1} f'`），标记被挤掉时宁可当成“无新日志”也不要误判。
18. **PPPoE 判定别指望即时**：口上没有服务器时 pppd 要 **35 秒**才报 `Timeout waiting for PADO packets` / `Unable to complete PPPoE Discovery phase 1`，窗口比它短就白等满窗还拿不到结论；这台机也没有 `pppoe-discovery`/`pbs`，无法先抓 PADI 预筛，只能顺序试拨。

---

## 9. 回滚

| 情况 | 做法 |
| --- | --- |
| 升级后不满意 | 直接刷回上一个 Release 的 `sysupgrade.bin`（路径 A） |
| 写 env 后想撤销 | `python3 f7005_env.py restore back/env.orig.*.bin --write --i-have-ttl`，或 `set-bootcmd --value zxboot` |
| bootweb 写完 root/kernel 后变砖 | TTL + U-Boot + TFTP（路径 D），或用**你自己的原厂全片备份**按分区回写 |

> 刷机前请务必保留一份**全片 256MiB 备份**（`whole_flash.bin` + 分区目录 + manifest）。本仓库不含任何人的固件备份，请自行保管。

---

## 10. 重新编译本固件

工作流基于 [P3TERX/Actions-OpenWrt](https://github.com/P3TERX/Actions-OpenWrt) 约定，配置来自 [keduowei/AutoOpenwrt](https://github.com/keduowei/AutoOpenwrt) 的 `zx279133.yml` + `zte.config`。

| 工作流 | 用途 | 耗时 |
| --- | --- | --- |
| **ZXIC全系**（`zx279133.yml`） | 出固件 + 自动发 Release（tag `YYYY.MM.DD-HHMM`） | ~95 分钟 |
| **ConfigCheck**（`config-check.yml`） | 只跑 `make defconfig` 核验 `.config` 符号是否被选中（改 `zte.config` 后**先跑这个**） | ~10 分钟 |
| **PkgTest**（`pkg-test.yml`） | 单包编译验证（验证某个包/补丁能否编过） | 视包 |

```
Actions → 选工作流 → Run workflow（ref=main）
```

自定义点：

- `zte.config`：包与内核特性开关；
- `diy-part2.sh`：feeds 更新后注入 —— 拉取 [Openwrt-Passwall](https://github.com/Openwrt-Passwall) 三个仓库、固定 xray 版本、把 `patches/782-usb-net-rndis-zte-0581-rx-aggregation.patch` 拷进 `target/linux/generic/pending-7.3/`、把 `patches/aic8800-090-kernel-7.x-compat.patch` 拷进 `package/kernel/aic8800/patches/`；
- `files/`：直接落到 rootfs 的文件（网络预置、热插拔脚本、随身WiFi 页面、uci-defaults）；
- `patches/`：内核补丁与驱动补丁源文件。

**注意**：`files/` 里的可执行脚本要靠 git 权限位保留 `755`（Windows 上提交时用 `git update-index --chmod=+x <文件>`）；不过 `/sbin/hotplug-call` 是用 `( . $script )` 子 shell **source** 的，热插拔脚本即使 644 也能跑、脚本里的 `exit` 也安全。

---

## 11. 仓库结构

```
.github/workflows/zx279133.yml     固件构建 + 发 Release
.github/workflows/config-check.yml defconfig 符号核验
.github/workflows/pkg-test.yml     单包编译验证
zte.config                         本机构建配置
diy-part1.sh / diy-part2.sh        构建前/后自定义（补丁与 feeds 注入）
patches/                           内核补丁（RNDIS RX 聚合）、驱动补丁（aic8800 内核 7.x 兼容）
files/etc/config/network           预置网络：LAN=lan1~3(192.168.1.1/24)，WAN=lan4(DHCP,metric 10)，wanusb(metric 30)
files/etc/hotplug.d/usb/40-aic8800 USB 网卡存储模式弹出 + 用户态重新下发固件
files/etc/hotplug.d/net/40-wanusb  USB 网卡（RNDIS/NCM/ECM/ipheth）自动绑到 wanusb
files/etc/hotplug.d/ieee80211/11-usbwifi  phy 增删后收敛无线配置
files/etc/uci-defaults/99-wanusb-zone    wanusb 并入 firewall wan 区
files/etc/uci-defaults/99-fw-fullcone    fullcone=0 + flow_offloading_hw=0
files/etc/uci-defaults/99-wifistick-enable 开机回写 rx_agg_kib
files/usr/libexec/wifistick-status|agg   随身WiFi 状态采集 / 聚合上限调节
files/usr/sbin/aic8800-switch            AIC 网卡切换助手
files/usr/sbin/usbwifi-normalize         无线配置收敛
files/usr/share/luci/menu.d、rpcd/acl.d、www/.../wifistick/index.js  「网络 → 随身WiFi」页面
files/etc/config/portblind         盲插开关与调参（enabled/mode/probe_timeout/down_grace/rescan_interval/wan_port）
files/usr/sbin/port-blind          有线口 WAN/LAN 盲插守护进程
files/etc/init.d/port-blind        盲插服务（procd，START=97）
files/etc/uci-defaults/99-port-blind  首次开机启用盲插
```

---

## 12. 安全与风险

- 写 NAND / 写 env 属**不可逆**操作：先做全片备份，确认 `others` 尾部全 `0xFF`、坏块为 0，再动手；失败只能 TTL 或编程器救。
- env 是**单副本**，写坏即失去引导；写前备份、写后回读校验（md5 + `bootcmd`/`bootweb` 双重确认）。
- bootweb **不能安装自己**：首次安装仍需一条 Linux 通道（telnet/SSH）或 U-Boot 控制台。
- 本仓库**不含**任何厂商固件镜像、不含 root 密码哈希、不含逐机指纹备份。
- 刷机请只针对**你自己拥有或有权处置**的设备。
