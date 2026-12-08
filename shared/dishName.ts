/** 菜名去重使用的规范化：全半角统一、去掉所有空白。 */
export const normalizeDishName = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').trim();
