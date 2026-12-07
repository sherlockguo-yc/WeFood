import { describe, expect, it } from 'vitest';
import { suggestBrandName } from '../shared/brands.js';

const brand = (name: string, restaurantCount = 1) => ({ name, restaurantCount });

describe('suggestBrandName', () => {
  it('匹配品牌前缀和品类后缀', () => {
    expect(suggestBrandName('同仁四季椰子鸡(福田车公庙店)', [brand('同仁四季', 3)])?.name).toBe('同仁四季');
    expect(suggestBrandName('海底捞火锅(海岸城店)', [brand('海底捞', 2)])?.name).toBe('海底捞');
  });

  it('两个字的品牌只在完整命中或分隔符后命中，避免误配', () => {
    expect(suggestBrandName('同仁堂药店', [brand('同仁', 2)])).toBeNull();
    expect(suggestBrandName('同仁(车公庙店)', [brand('同仁', 1)])?.name).toBe('同仁');
  });

  it('优先选择最长命中的品牌', () => {
    expect(suggestBrandName('同仁四季椰子鸡(店)', [brand('同仁四季'), brand('同仁四季椰子鸡')])?.name).toBe('同仁四季椰子鸡');
  });

  it('忽略空格、全半角和大小写差异', () => {
    expect(suggestBrandName('海底捞　火锅(店)', [brand('海底捞')])?.name).toBe('海底捞');
    expect(suggestBrandName('sushi house（店）', [brand('Sushi House')])?.name).toBe('Sushi House');
  });

  it('忽略没有分店的品牌和空店名', () => {
    expect(suggestBrandName('海底捞火锅', [brand('海底捞', 0)])).toBeNull();
    expect(suggestBrandName('', [brand('海底捞')])).toBeNull();
  });
});
