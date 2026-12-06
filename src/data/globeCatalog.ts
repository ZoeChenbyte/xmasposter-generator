/**
 * 圣诞球盲盒图鉴配置
 *
 * 【新增圣诞球 2 步指南】
 * 1. 把透明底圣诞球 PNG 放进 `public/globes/` 目录；
 * 2. 在下方 `GLOBE_CATALOG` 数组末尾追加一项 `{ id, code, name, imageFile, blessingLines }` 即可自动生效。
 */
export interface GlobeItem {
  id: string;
  code: string;
  name: string;
  /** 相对于 `public/` 的图片路径 */
  imageFile: string;
  /** 票根右下角三行祝福文案 */
  blessingLines: [string, string, string];
}

export const GLOBE_CATALOG: GlobeItem[] = [
  {
    id: 'alien-tea-cat',
    code: 'NO.01',
    name: '外星柠檬茶小猫',
    imageFile: 'globes/alien-tea-cat.png',
    blessingLines: [
      '哔哔啵啵',
      '来自喵星的圣诞热茶已精准空投',
      '愿你今晚被宇宙级好运拥抱',
    ],
  },
  {
    id: 'stocking-smug-cat',
    code: 'NO.02',
    name: '圣诞袜坏笑猫猫',
    imageFile: 'globes/stocking-smug-cat.png',
    blessingLines: [
      '哼哼 被我钻进圣诞袜了吧',
      '今晚的偏爱和礼物都归你独占',
      '愿你新岁嘴角永远藏着小得意',
    ],
  },
  {
    id: 'chubby-kangaroo',
    code: 'NO.03',
    name: '肥嘟嘟围巾袋鼠',
    imageFile: 'globes/chubby-kangaroo.png',
    blessingLines: [
      '叮咚 你的圣诞好运正在派送',
      '哪怕风雪再大也会准时抱住你',
      '愿你胆子永远肥嘟嘟 兜里揣满满',
    ],
  },
  {
    id: 'santa-nailong',
    code: 'NO.04',
    name: '圣诞老人奶娃',
    imageFile: 'globes/santa-nailong.png',
    blessingLines: [
      '本圣诞快乐娃已扛袋出发',
      '满满一麻袋烦恼清空券全送你',
      '愿你吃饱睡好 每天笑到停不下',
    ],
  },
  {
    id: 'gta-cj',
    code: 'NO.05',
    name: '加载中 CJ',
    imageFile: 'globes/gta-cj.png',
    blessingLines: [
      '圣诞好运正在疯狂加载中',
      '别催了 烦恼已自动卡死掉线',
      '愿你今夜脑子放空 快乐秒加载',
    ],
  },
  {
    id: 'intl-doujie',
    code: 'NO.06',
    name: '国际豆姐',
    imageFile: 'globes/intl-doujie.png',
    blessingLines: [
      '国际豆姐已开启冬日巡游',
      '围巾裹住暖意 MAX模式加载中',
      '愿你新岁token够用 技能点满',
    ],
  },
  {
    id: 'green-alien-cat',
    code: 'NO.07',
    name: '蹦迪外星绿猫',
    imageFile: 'globes/green-alien-cat.png',
    blessingLines: [
      '收到来自绿喵星的蹦迪信号',
      '今晚拒绝 emo 一起举爪摇摆',
      '愿你整年活力满格 怪可爱又自由',
    ],
  },
  {
    id: 'babo-owl',
    code: 'NO.08',
    name: '巴博一毛',
    imageFile: 'globes/babo-owl.png',
    blessingLines: [
      '喵呜携圣诞帽准时报道',
      '圆滚滚的小脑袋里只装好运',
      '愿你新的一年钱包鼓鼓 稳稳起飞',
    ],
  },
  {
    id: 'bull-comes',
    code: 'NO.09',
    name: '墨镜大佬牛来',
    imageFile: 'globes/bull-comes.png',
    blessingLines: [
      '牛来圣诞来',
      '新的一年财气与好运双双起飞',
      '愿你万事都牛 钱包永远红火火',
    ],
  },
];

/** 随机抽取一款圣诞球，且保证不与当前款连续重复 */
export function drawRandomGlobe(excludeId?: string): GlobeItem {
  const pool = GLOBE_CATALOG.filter((item) => item.id !== excludeId);
  const candidates = pool.length > 0 ? pool : GLOBE_CATALOG;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/** 拼接兼容 `./` 子路径部署的静态资源路径 */
export function getAssetUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || './';
  return base.endsWith('/') ? `${base}${relPath}` : `${base}/${relPath}`;
}
