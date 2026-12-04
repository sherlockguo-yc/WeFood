import { z } from 'zod';
import { locationSchema } from './geo.js';
import { dishOriginSchema } from './dishReferences.js';
export type { Period } from './period.js';

const text = (max = 200) => z.string().trim().max(max);
const ids = z.array(z.string().min(1).max(100)).max(100).default([]);
const tagList = z.array(text(40).min(1)).max(30).default([]);

export const opinionSchema = z.object({
  personId: z.string().min(1).max(100),
  dishId: z.string().min(1).max(100).optional(),
  feeling: z.enum(['like', 'good', 'neutral', 'dislike']).nullable().default(null),
  again: z.boolean().nullable().default(null),
  note: text(2000).default('')
});

export const schemas = {
  people: z.object({ name: text(60).min(1, '请填写名字'), archived: z.boolean().default(false), position: z.number().int().min(0).max(10000).nullable().default(null) }),
  restaurants: z.object({
    name: text(120).min(1, '请填写店名'),
    brandId: z.string().max(100).default(''),
    brandName: text(120).default(''),
    address: text(300).default(''),
    location: locationSchema.nullable().default(null),
    note: text(4000).default(''),
    tags: tagList,
    budget: z.number().int().nonnegative().max(1000000).nullable().default(null),
    archived: z.boolean().default(false),
    wantToVisit: z.boolean().default(false),
    photos: ids,
    menuUrl: text(2000).default(''),
    menuProgram: text(500).default(''),
    menuQr: z.string().min(1).max(100).nullable().default(null)
  }),
  dishes: z.object({
    name: text(120).min(1, '请填写菜名'),
    restaurantId: z.string().min(1).max(100),
    brandId: z.string().max(100).default(''),
    variant: text(100).default(''),
    origin: dishOriginSchema.nullable().default(null),
    note: text(4000).default(''),
    tags: tagList,
    archived: z.boolean().default(false),
    photos: ids
  }),
  opinions: opinionSchema.extend({ restaurantId: z.string().min(1).max(100) }),
  tags: z.object({ name: text(40).min(1, '请填写标签名'), category: z.enum(['口味', '场景', '自定义']).default('自定义') })
};

export type Resource = keyof typeof schemas;
export type UserInfo = { id: string; username: string; role: string };
