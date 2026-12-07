import { z } from 'zod';
import { schemas } from './contracts.js';
import { locationSchema } from './geo.js';

const text = (max: number) => z.string().trim().max(max);
const tags = z.array(text(40).min(1)).max(30).default([]);
const feelings = z.enum(['like', 'good', 'neutral', 'dislike']);

/**
 * 大模型抽取结果：人物用名字、菜品用菜名，还没映射到 id 和下标。
 * 与草稿分开，是因为模型可能给出库里没有的人名和标签，需要服务端再过滤一次。
 */
export const extractionSchema = z.object({
  restaurant: z.object({
    name: text(120).default(''),
    addressText: text(300).default(''),
    budget: z.number().int().nonnegative().max(1000000).nullable().default(null),
    tags,
    note: text(4000).default(''),
    wantToVisit: z.boolean().default(false),
    brandName: text(120).default('')
  }),
  dishes: z.array(z.object({
    name: text(120).min(1),
    variant: text(100).default(''),
    tags,
    note: text(4000).default('')
  })).max(50).default([]),
  opinions: z.array(z.object({
    personName: text(60).min(1),
    dishName: text(120).nullable().default(null),
    feeling: feelings.nullable().default(null),
    again: z.boolean().nullable().default(null),
    note: text(2000).default('')
  })).max(50).default([]),
  warnings: z.array(text(200).min(1)).max(10).default([])
});
export type Extraction = z.infer<typeof extractionSchema>;

export const draftDishSchema = z.object({
  name: text(120).min(1),
  variant: text(100).default(''),
  tags,
  note: text(4000).default('')
});
export type DraftDish = z.infer<typeof draftDishSchema>;

export const draftOpinionSchema = z.object({
  personId: z.string().max(100).default(''),
  personName: text(60).default(''),
  /** 指向 draft.dishes 的下标；null 表示对店铺整体的评价。 */
  dishIndex: z.number().int().min(0).max(49).nullable().default(null),
  feeling: feelings.nullable().default(null),
  again: z.boolean().nullable().default(null),
  note: text(2000).default('')
});
export type DraftOpinion = z.infer<typeof draftOpinionSchema>;

export const placeCandidateSchema = z.object({
  name: text(120).min(1),
  address: text(300).default(''),
  location: locationSchema
});
export type PlaceCandidate = z.infer<typeof placeCandidateSchema>;

/** 草稿：服务端存储、用户可编辑的最终结构。店铺部分直接复用 restaurants 的 schema，避免字段漂移。 */
export const draftSchema = z.object({
  transcript: text(4000).default(''),
  restaurant: schemas.restaurants,
  placeCandidates: z.array(placeCandidateSchema).max(5).default([]),
  dishes: z.array(draftDishSchema).max(50).default([]),
  opinions: z.array(draftOpinionSchema).max(50).default([]),
  warnings: z.array(text(200).min(1)).max(10).default([])
});
export type VoiceDraftData = z.infer<typeof draftSchema>;
export type VoiceDraft = VoiceDraftData & {
  id: string;
  status: 'ready' | 'committed';
  restaurantId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** 提交草稿。opinionPolicy 只在出现已有评价冲突时由用户选择后带上。 */
export const commitSchema = z.object({
  restaurant: schemas.restaurants,
  dishes: z.array(draftDishSchema).max(50).default([]),
  opinions: z.array(draftOpinionSchema).max(50).default([]),
  opinionPolicy: z.enum(['skip', 'overwrite']).optional()
});
export type CommitInput = z.infer<typeof commitSchema>;

export type OpinionConflict = { personName: string; dishName: string; feeling: string | null; again: boolean | null; note: string };
export type PoiConflict = { id: string; name: string; address: string };
