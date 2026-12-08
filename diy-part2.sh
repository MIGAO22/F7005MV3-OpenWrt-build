#!/bin/bash
#
# https://github.com/P3TERX/Actions-OpenWrt
# File name: diy-part2.sh
# Description: OpenWrt DIY script part 2 (After Update feeds)
#
# Copyright (c) 2019-2024 P3TERX <https://p3terx.com>
#
# This is free software, licensed under the MIT License.
# See /LICENSE for more information.
#

# Modify default IP
#sed -i 's/192.168.1.1/192.168.50.5/g' package/base-files/files/bin/config_generate

# Modify default theme
#sed -i 's/luci-theme-bootstrap/luci-theme-argon/g' feeds/luci/collections/luci/Makefile

# Modify hostname
#sed -i 's/OpenWrt/P3TERX-Router/g' package/base-files/files/bin/config_generate

# ===== PassWall / PassWall2（Openwrt-Passwall 最新源码）=====
# 移除 feeds 里过时的 passwall 与核心包，改用官方仓库最新代码
rm -rf feeds/luci/applications/luci-app-passwall
rm -rf package/feeds/luci/luci-app-passwall
for p in xray-core v2ray-geodata sing-box chinadns-ng dns2socks hysteria ipt2socks microsocks naiveproxy shadowsocks-rust shadowsocksr-libev simple-obfs tcping v2ray-plugin xray-plugin geoview shadow-tls smartdns; do
  rm -rf "feeds/packages/net/$p" "package/feeds/packages/$p"
done
git clone --depth 1 https://github.com/Openwrt-Passwall/openwrt-passwall-packages package/passwall-packages
git clone --depth 1 https://github.com/Openwrt-Passwall/openwrt-passwall package/passwall-luci
git clone --depth 1 https://github.com/Openwrt-Passwall/openwrt-passwall2 package/passwall2-luci

# xray-core 26.11.9 起要求 Go 1.27，构建树是 Go 1.26.11；固定到 26.7.28（go 1.26）
sed -i -e 's/^PKG_VERSION:=.*/PKG_VERSION:=26.7.28/' \
       -e 's/^PKG_HASH:=.*/PKG_HASH:=a9afe86349c7bd3e6cae60125e62a5ada09d102e1a2760623e77c24a84dbfb46/' \
       package/passwall-packages/xray-core/Makefile

# ===== USB WiFi（RT3573/AIC8800D80）与随身 WiFi RNDIS =====
# ZTE 19d2:0581 随身 WiFi RNDIS RX 聚合补丁（针对内核 7.3.7 重新生成）
mkdir -p target/linux/generic/pending-7.3
cp "$GITHUB_WORKSPACE/patches/782-usb-net-rndis-zte-0581-rx-aggregation.patch" \
   target/linux/generic/pending-7.3/

# aic8800 USB 驱动适配内核 7.x：补回被移除的 in_irq()/strncpy()
cp "$GITHUB_WORKSPACE/patches/aic8800-090-kernel-7.x-compat.patch" \
   package/kernel/aic8800/patches/
