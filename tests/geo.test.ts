import { describe, expect, it } from 'vitest';
import { cityFromAddress } from '../shared/geo.js';

describe('cityFromAddress', () => {
  it('从常见中文地址中提取城市', () => {
    expect(cityFromAddress('广东省深圳市南山区科技园1号')).toBe('深圳市');
    expect(cityFromAddress('深圳市福田区福华路2号')).toBe('深圳市');
    expect(cityFromAddress('北京市海淀区中关村')).toBe('北京市');
    expect(cityFromAddress('内蒙古自治区呼和浩特市新城区')).toBe('呼和浩特市');
    expect(cityFromAddress('南山区科技园')).toBe('');
  });
});
