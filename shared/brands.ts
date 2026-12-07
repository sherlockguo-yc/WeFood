/** 品牌名用于展示，保留原始大小写；比较时用 brandNameKey。 */
export const normalizeBrandName = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim();

/** 账号内品牌去重使用的键：忽略空格差异和大小写。 */
export const brandNameKey = (name: string) => normalizeBrandName(name).toLowerCase();

export type BrandCandidate = { name: string; restaurantCount: number };

/** 两个字的品牌名只在完整命中或以分隔符/括号结束时才算命中，避免「同仁」误配「同仁堂」。 */
const SHORT_BRAND_END = /^[\s(（·\-—]/;

/**
 * 根据店名和已有品牌推断可能的品牌。
 * 只用于给出候选建议，不直接写入 brandId；需要用户确认。
 */
export function suggestBrandName(shopName: string, brands: BrandCandidate[]): BrandCandidate | null {
  const name = normalizeBrandName(shopName);
  if (!name) return null;
  const lower = name.toLowerCase();
  const hit = brands
    .filter(brand => brand.restaurantCount > 0 && normalizeBrandName(brand.name))
    .map(brand => ({ brand, key: brandNameKey(brand.name) }))
    .filter(({ key }) => key && lower.startsWith(key))
    .filter(({ key }) => {
      if (key.length >= 3) return true;
      const rest = name.slice(key.length);
      return !rest || SHORT_BRAND_END.test(rest);
    })
    .sort((a, b) => b.key.length - a.key.length)[0];
  return hit?.brand ?? null;
}
