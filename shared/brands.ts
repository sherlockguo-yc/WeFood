/** 品牌名用于展示，保留原始大小写；比较时用 brandNameKey。 */
export const normalizeBrandName = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim();

/** 账号内品牌去重使用的键：忽略空格差异和大小写。 */
export const brandNameKey = (name: string) => normalizeBrandName(name).toLowerCase();
