'use strict';
'require fs';
'require form';
'require dom';
'require view';

function callStatus() {
	return fs.exec('/usr/libexec/wifistick-status', []).then(function(res) {
		return res && typeof res.stdout === 'string' ? res.stdout : '';
	});
}

function fmtUptime(secs) {
	secs = secs || 0;
	var d = Math.floor(secs / 86400),
	    h = Math.floor((secs % 86400) / 3600),
	    m = Math.floor((secs % 3600) / 60),
	    s = secs % 60;
	if (d > 0) return '%d天%d小时'.format(d, h);
	if (h > 0) return '%d小时%d分'.format(h, m);
	if (m > 0) return '%d分%d秒'.format(m, s);
	return '%d秒'.format(s);
}

function badge(ok, txtYes, txtNo) {
	return E('span', {
		style: 'display:inline-block;padding:.15em .5em;border-radius:.35em;font-weight:600;color:#fff'
			+ ';background:' + (ok ? '#5e9f35' : '#aa3938')
	}, ok ? txtYes : txtNo);
}

function row(k, v) {
	return E('div', { class: 'tr' }, [
		E('div', { class: 'td left', style: 'width:33%;font-weight:600' }, k),
		E('div', { class: 'td left' }, v)
	]);
}

function aggLabel(d) {
	if (typeof d.agg_kib !== 'number' || d.agg_kib < 0)
		return _('当前 rndis_host 模块没有 rx_agg_kib 参数（本固件的 782 补丁才带）');
	if (d.agg_kib === 0)
		return _('原版 2048 字节上限（未修复）');
	return '%s KiB'.format(d.agg_kib);
}

function statusRows(d) {
	var dns = (d.dns || '-').trim();
	var rows = [];
	if (d.__dbg)
		rows.push(row(_('调试:浏览器收到的数据'), E('code', { style: 'word-break:break-all' }, String(d.__dbg))));
	rows.push(
		row(_('设备'), d.usb_name ? '%s（USB ID 19d2）'.format(d.usb_name.trim()) : _('未检测到中兴随身WiFi')),
		row(_('USB 网卡'), [ E('code', {}, d.ifname || '-'), ' ', badge(!!d.present, _('已枚举'), _('不存在')) ]),
		row(_('USB 载波'), badge(!!d.carrier, _('正常'), _('无'))),
		row(_('接口拨号'), badge(!!d.linked, _('已上线'), _('未连接'))),
		row(_('IPv4 地址'), d.linked && d.ip && d.ip !== '-' ? '%s / %s'.format(d.ip, d.mask) : '-'),
		row(_('网关'), d.gw && d.gw !== '-' ? d.gw : '-'),
		row(_('DNS'), dns || '-'),
		row(_('外网探测'), badge(!!d.ping_ok, _('通畅'), _('不通'))),
		row(_('下载吞吐(采样)'), '%s KB/s'.format(d.speed)),
		row(_('接收聚合上限'), aggLabel(d)),
		row(_('接收统计'), '%s 包 / 错 %s（长度错 %s）'.format(d.rx_packets || 0, d.rx_errors || 0, d.rx_length_errors || 0)),
		row(_('本次在线'), fmtUptime(d.uptime)),
		row(_('接口跃点'), '%s'.format(d.metric)),
		row(_('开机自启'), badge(d.auto == 1, _('开'), _('关')))
	);
	return rows;
}

function parseStatus(v) {
	var dbg = 'typeof=' + typeof v + ' raw=' + String(v === undefined ? '<undefined>' : v).substring(0, 220);
	var d = v;
	if (typeof d === 'object' && d !== null && typeof d.stdout === 'string')
		d = d.stdout;
	if (typeof d === 'string') {
		try { d = JSON.parse(d); } catch(e) { d = {}; }
	}
	if (typeof d !== 'object' || d === null)
		d = {};
	if (Object.keys(d).length === 0)
		d.__dbg = dbg;
	if (d.usb_name === '-' || (typeof d.usb_name === 'string' && !d.usb_name.trim()))
		d.usb_name = '';
	return d;
}

return view.extend({
	title: _('随身WiFi'),

	render: function() {
		var m = new form.Map('network', _('随身WiFi'),
			_('USB 上网出口（接口名 wanusb）：中兴随身WiFi 走 RNDIS，手机 USB 共享走 NCM/ECM/RNDIS。修改后点击“保存并应用”立即生效。'));

		var s = m.section(form.NamedSection, 'wanusb', 'interface', _('USB 共享接口'));
		s.addremove = false;
		s.anonymous = false;

		var o = s.option(form.DummyValue, '_status', _('当前状态'));
		o.load = function() {
			return callStatus().catch(function(err) {
				return JSON.stringify({ __dbg: '加载失败: ' + String(err) });
			});
		};
		o.renderWidget = function(section_id, option_id, cfgvalue) {
			var data = parseStatus(cfgvalue);

			var grid = E('div', { class: 'table cbi-section-table' }, statusRows(data));
			var aggBox = E('div', { style: 'margin-top:1em' });

			function renderAgg(d) {
				var supported = typeof d.agg_kib === 'number' && d.agg_kib >= 0;
				var sel = E('select', { class: 'cbi-input-select', style: 'max-width:24em' });
				[
					['0', _('原版 2048 字节（未修复，下载极慢）')],
					['16', '16 KiB'],
					['32', '32 KiB'],
					['64', '64 KiB（推荐，本固件默认值）'],
					['128', '128 KiB（参考机型实测不兼容：接收会完全停止）']
				].forEach(function(p) {
					sel.appendChild(E('option', { value: p[0] }, p[1]));
				});
				sel.value = String(supported ? d.agg_kib : (d.agg_saved || 64));
				sel.disabled = !supported;

				var apply = E('button', { class: 'btn cbi-button', style: 'margin-left:.5em' }, _('应用'));
				apply.disabled = !supported;
				var msg = E('div', { style: 'margin-top:.4em;color:#666' },
					supported ? _('修改后点“应用”：写入模块参数并重新绑定 rndis_host，约需几秒到半分钟。') :
						_('手机 USB 共享（NCM/ECM）没有这个参数，只有 RNDIS 才需要调接收聚合。'));

				apply.addEventListener('click', function() {
					var v = sel.value;
					if (v === '128' && !window.confirm(_('128 KiB 在参考机型上实测会让接收完全停止（无网络）。确定要试吗？')))
						return;
					if (v === '0' && !window.confirm(_('退回原版 2048 字节上限后，下载会掉回 1~35KB/s。确定要回退吗？')))
						return;
					apply.disabled = true;
					apply.classList.add('spinning');
					dom.content(msg, _('正在应用并重绑设备，请稍候（最多约30秒）…'));
					fs.exec('/usr/libexec/wifistick-agg', ['set', v]).then(function(res) {
						var r = {};
						try { r = JSON.parse(res && res.stdout || '{}'); } catch(e) {}
						if (r.ok) {
							dom.content(msg, r.link_up ?
								_('已应用 %s KiB，接口已恢复上线。').format(v) :
								_('已应用 %s KiB，但接口未在时限内上线，可点“刷新状态”复查。').format(v));
						} else {
							dom.content(msg, _('应用失败：%s').format(
								r.reason === 'unsupported' ? _('当前模块不支持调节') : String(r.reason || '未知错误')));
						}
						return callStatus();
					}).then(function(stdout) {
						var nd = parseStatus(stdout);
						dom.content(grid, statusRows(nd));
						renderAgg(nd);
					}).catch(function(err) {
						dom.content(msg, _('RPC失败: ') + String(err));
						apply.disabled = false;
						apply.classList.remove('spinning');
					});
				});

				dom.content(aggBox, [
					E('div', { style: 'font-weight:600;margin-bottom:.3em' }, _('RNDIS 接收聚合上限（rx_agg_kib）')),
					E('div', {}, [ sel, apply ]),
					msg
				]);
			}

			renderAgg(data);

			var btn = E('button', { class: 'btn cbi-button' }, _('刷新状态'));
			btn.addEventListener('click', function() {
				btn.classList.add('spinning');
				btn.disabled = true;
				callStatus().then(function(stdout) {
					var nd = parseStatus(stdout);
					dom.content(grid, statusRows(nd));
					renderAgg(nd);
				}).catch(function(err) {
					dom.content(grid, statusRows({ __dbg: 'RPC失败: ' + String(err) }));
				}).finally(function() {
					btn.classList.remove('spinning');
					btn.disabled = false;
				});
			});

			return E('div', {}, [ grid, btn, aggBox ]);
		};

		o = s.option(form.Flag, 'auto', _('开机自动连接'), _('关闭后 USB 共享不再自动拨号上网。'));
		o.default = '1';

		o = s.option(form.Value, 'metric', _('接口跃点'), _('数值越小优先级越高；有线 WAN(lan4) 为 10，这里默认 30 作兜底出口。'));
		o.datatype = 'uint';
		o.placeholder = '30';

		o = s.option(form.Value, 'macaddr', _('MAC 地址覆盖'), _('部分运营商绑定 MAC 时填写，一般留空。'));
		o.optional = true;
		o.placeholder = _('留空使用设备默认');

		return m.render();
	}
});
