import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const originSchema = z.object({
  publisher: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(200),
  url: z.string().url().max(2000).refine(value => value.startsWith('https://'), '来源链接必须使用 HTTPS').optional(),
  photoId: z.string().uuid().optional(),
  publishedAt: day.nullable(),
  checkedAt: day,
  scope: z.enum(['brand', 'branch']),
  coverage: z.literal('partial'),
  restaurantName: z.string().max(120).optional(),
  address: z.string().max(300).optional(),
  rawName: z.string().max(120).optional()
});
const validOrigin = originSchema.refine(o => !!o.url !== !!o.photoId, '来源必须为公开HTTPS链接或私人菜单附件之一');
export const dishOriginSchema = originSchema.extend({ evidence: z.array(validOrigin).max(12).optional() }).refine(o => !!o.url !== !!o.photoId, '来源必须为公开HTTPS链接或私人菜单附件之一');
export type DishOrigin = z.infer<typeof dishOriginSchema>;
export const normalizeDishName = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').trim();
