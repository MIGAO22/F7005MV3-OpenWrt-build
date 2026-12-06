# ZXHN F7005MV3 OpenWrt（含 PassWall / PassWall2）

基于 [keduowei/AutoOpenwrt](https://github.com/keduowei/AutoOpenwrt) 的
`zx279133.yml` 工作流，为本机（ZXHN F7005MV3，中兴 ZX279133，2×Cortex-A53）
编译 ImmortalWrt，并集成：

- PassWall（luci-app-passwall）与 PassWall2（luci-app-passwall2），源码取自
  [Openwrt-Passwall](https://github.com/Openwrt-Passwall) 官方仓库（最新 main）
- Nftables 透明代理所需内核模块（kmod-nft-tproxy / kmod-nft-socket / kmod-nft-nat）
- xray-core / sing-box 双核心
- 中文界面（luci-i18n-passwall-zh-cn / luci-i18n-passwall2-zh-cn）
- 预置实机网络配置：LAN = lan1~lan3（192.168.1.1/24），WAN = lan4（DHCP）

## 编译

Actions → **ZXIC全系** → Run workflow（workflow_dispatch）。

## 刷机

产物在 Release 中：`immortalwrt-zte-zx279133-zte_f7005mv3-squashfs-sysupgrade.bin`，
通过 bootweb（启动时按住 Reset，电脑 192.168.9.2/24，打开 http://192.168.9.1）上传刷入。
