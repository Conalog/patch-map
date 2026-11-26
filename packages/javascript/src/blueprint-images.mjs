import {isImageSource} from './image-source.mjs';

const baseUrl = 'https://file.conalog.com/files/patch-map/2026/11-26/';
const iconFiles = new Map([
  ['inverter', 'iisi22jvc7kc3my.svg'],
  ['edge', '9yhxwt9qky15sux.svg'],
  ['combiner', '1v1q0uaksjue2m5.svg'],
  ['stick', '6uz21t54k2hrjl8.svg'],
  ['router', 'var7pee2nl22590.svg'],
  ['insolation_sensor', 'ox0kmjd4lmgp9hr.svg'],
  ['fire_sensor', 'm1zah2daw3jnjwq.svg'],
  ['loading', 'ba9vqbn1jquvl0l.svg'],
  ['device', 'k4w8se6wdk69pwz.svg'],
  ['warning', 'qfggf33gcdk70wl.svg'],
  ['wifi', 'g6pvdnnoqkzs40s.svg'],
  ['cloud_alert', 'lbkwojk434vw1k9.svg'],
  ['inverter_frame', '7bnl8fxpdqswz9v.svg'],
  ['ess', '58s91aix6lxt28r.svg'],
  ['dc_switch', 'dsd217wl3m82avi.svg'],
  ['mppt', 'tsnluzunaksrvvp.svg'],
  ['string', 'gl9hxtxfclhce7x.svg'],
  ['object', 'fsw7g5tkop7vvfc.svg'],
]);

const legacyAliases = new Map([
  ['plantmapEdge', 'edge'],
  ['cloudAlert', 'cloud_alert'],
  ['inverterFrame', 'inverter_frame'],
  ['wiringDcSwitch', 'dc_switch'],
  ['wiringMppt', 'mppt'],
  ['wiringString', 'string'],
]);

export function resolveBlueprintImage(source) {
  const file = iconFiles.get(legacyAliases.get(source) ?? source);
  if (file) return baseUrl + file;
  if (isImageSource(source)) return source;
}
