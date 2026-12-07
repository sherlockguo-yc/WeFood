import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

const USER = 'e2e_owner';
const PASS = 'e2e-password-123';
const SETUP_TOKEN = 'e2e-setup-token-0001';

function watch(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('response', r => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  return errors;
}

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name });

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('当前主流程：人物、店铺、菜品、评价、搜索与分享', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await ctx.newPage();
  const errors = watch(page);
  const photo = await sharp({ create: { width: 160, height: 100, channels: 3, background: { r: 196, g: 138, b: 88 } } }).png().toBuffer();

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '初始化 WeFood' })).toBeVisible();
  await page.getByLabel('用户名').fill(USER);
  await page.getByLabel('密码').fill(PASS);
  await page.getByLabel('初始化令牌').fill(SETUP_TOKEN);
  await page.getByRole('button', { name: '创建账号' }).click();
  await expect(page.getByRole('heading', { name: '今天吃什么' })).toBeVisible();
  await expect(page.getByText('还没有店铺')).toBeVisible();

  await nav(page, '我的').click();
  await page.getByRole('link', { name: '人物与标签' }).click();
  const peopleCard = page.getByRole('region', { name: '人物' });
  await peopleCard.getByLabel('新人物名字').fill('小宝');
  await peopleCard.getByRole('button', { name: '添加' }).click();
  await expect(peopleCard.getByText('小宝')).toBeVisible();
  await peopleCard.getByRole('button', { name: '小宝上移' }).click();
  await expect(peopleCard.locator('.person-name').first()).toHaveText('小宝');

  // 添加店铺走整页表单，不再原地展开
  await nav(page, '店铺').click();
  await page.locator('.shop-toolbar').getByRole('button', { name: '添加店铺' }).click();
  await expect(page).toHaveURL(/\/shops\/new$/);
  const shopForm = page.locator('form.card.restaurant-form');
  await shopForm.getByLabel('店名').fill('测试小馆');
  await shopForm.getByLabel('店铺地址').fill('测试路 100 号');
  await expect(shopForm.getByLabel('人均（元）')).toBeVisible();
  await shopForm.getByRole('button', { name: '地图选店' }).click();
  const placePage = page.locator('.place-page');
  await expect(placePage).toBeVisible();
  await expect(placePage.getByRole('heading', { name: '选择店铺位置' })).toBeVisible();
  await placePage.getByRole('button', { name: '返回' }).click();
  await expect(page.locator('.place-page')).toHaveCount(0);
  await expect(shopForm.getByLabel('店名')).toHaveValue('测试小馆');
  await shopForm.getByRole('button', { name: /点餐方式/ }).click();
  await shopForm.locator('.qr-input input[type=file]').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: photo });
  await expect(shopForm.locator('.qr-form-preview')).toBeVisible();
  await shopForm.locator('.photo-input input[type=file]').setInputFiles([
    { name: 'shop.png', mimeType: 'image/png', buffer: photo },
    { name: 'shop-2.png', mimeType: 'image/png', buffer: photo }
  ]);
  await expect(shopForm.locator('.photo img')).toHaveCount(2);
  await shopForm.getByRole('button', { name: '添加店铺' }).click();
  await expect(page.getByRole('heading', { name: '测试小馆', level: 1 })).toBeVisible();
  await expect(page.getByText('已添加店铺')).toBeVisible();
  await expect(page.getByText('点餐码', { exact: true })).toBeVisible();

  // 店铺照片集中在一个轮播里：封面不再和下方缩略图重复
  await expect(page.locator('.shop-gallery')).toBeVisible();
  await expect(page.locator('.shop-gallery-slide')).toHaveCount(2);
  await expect(page.locator('.shop-gallery-count')).toHaveText('1 / 2');
  await page.getByRole('button', { name: '第 2 张照片', exact: true }).click();
  await expect(page.locator('.shop-gallery-count')).toHaveText('2 / 2');
  await page.getByRole('button', { name: /查看第 2 张照片/ }).click();
  const lightbox = page.locator('.lightbox');
  await expect(lightbox).toBeVisible();
  await expect(lightbox.locator('.lightbox-count')).toHaveText('2 / 2');
  await lightbox.getByRole('button', { name: '上一张照片' }).click();
  await expect(lightbox.locator('.lightbox-count')).toHaveText('1 / 2');
  await lightbox.getByRole('button', { name: '关闭大图' }).click();
  await expect(page.locator('.lightbox')).toHaveCount(0);

  // 添加菜品是紧凑行内表单，规格可填
  await page.getByRole('button', { name: '添加菜品' }).click();
  const quickAdd = page.locator('form.compact-add');
  await quickAdd.getByLabel('菜名').fill('清蒸鱼');
  await quickAdd.getByLabel('规格（可选）').fill('例牌');
  await quickAdd.getByRole('button', { name: '标签、备注、照片' }).click();
  await quickAdd.locator('.photo-input input[type=file]').setInputFiles([
    { name: 'fish.png', mimeType: 'image/png', buffer: photo },
    { name: 'fish-2.png', mimeType: 'image/png', buffer: photo }
  ]);
  await expect(quickAdd.locator('.photo img')).toHaveCount(2);
  await quickAdd.getByRole('button', { name: '添加这道菜' }).click();
  const fish = page.locator('.dish-row', { hasText: '清蒸鱼' });
  await expect(fish).toBeVisible();
  await expect(fish.getByText('（例牌）')).toBeVisible();
  await expect(fish.locator('.dish-photos .dish-photo')).toHaveCount(2);
  await fish.getByRole('button', { name: /查看大图：清蒸鱼 照片 2/ }).click();
  await expect(lightbox.locator('.lightbox-count')).toHaveText('2 / 2');
  await lightbox.getByRole('button', { name: '关闭大图' }).click();
  await expect(page.locator('.lightbox')).toHaveCount(0);
  for (const name of ['凉拌木耳', '麻婆豆腐', '酸梅汤']) {
    await page.getByRole('button', { name: '添加菜品' }).click();
    await page.locator('form.compact-add').getByLabel('菜名').fill(name);
    await page.locator('form.compact-add').getByRole('button', { name: '添加这道菜' }).click();
    await page.locator('.dish-row', { hasText: name }).waitFor();
  }

  // 菜品评价走底部抽屉
  const rate = async (dish: string, person: string | null, feeling?: string, again?: string) => {
    await page.locator('.dish-row', { hasText: dish }).getByRole('button', { name: '评价' }).click();
    const sheet = page.getByRole('dialog', { name: /评价：/ });
    await expect(sheet).toBeVisible();
    if (person) await sheet.getByRole('group', { name: '谁的感受' }).getByRole('button', { name: person, exact: true }).click();
    if (feeling) await sheet.getByRole('group', { name: `${person ?? '我'}的感受` }).getByRole('button', { name: feeling, exact: true }).click();
    if (again) await sheet.getByRole('button', { name: again, exact: true }).click();
    await sheet.getByRole('button', { name: '保存评价' }).click();
    await expect(sheet).toHaveCount(0);
  };
  await rate('清蒸鱼', '我', '喜欢');
  await rate('清蒸鱼', '小宝', '喜欢');
  await expect(fish.getByText('两人都喜欢')).toBeVisible();
  await rate('凉拌木耳', '小宝', '不合口味');
  await rate('麻婆豆腐', '我', '喜欢', '想再吃');
  const summary = page.locator('.summary-block');
  const shopReview = page.locator('.shop-review');
  await expect(summary).toContainText('值得点');
  await expect(summary).toContainText('清蒸鱼');
  await expect(summary).toContainText('需要避开');
  await expect(summary).toContainText('凉拌木耳');
  await noHorizontalOverflow(page);

  // 店铺级评价
  await page.getByRole('button', { name: '评价店铺' }).click();
  const shopSheet = page.getByRole('dialog', { name: /评价：店铺整体评价/ });
  await shopSheet.getByRole('group', { name: '我的感受' }).getByRole('button', { name: '喜欢', exact: true }).click();
  await shopSheet.getByLabel('一句话（可选）').fill('环境不错，适合聚餐');
  await shopSheet.getByRole('button', { name: '保存评价' }).click();
  await expect(shopSheet).toHaveCount(0);
  await expect(shopReview).toContainText('我');
  await expect(shopReview).toContainText('环境不错，适合聚餐');

  // 清除评价用自定义确认弹窗
  await fish.getByRole('button', { name: '评价' }).click();
  const sheet2 = page.getByRole('dialog', { name: /评价：/ });
  await sheet2.getByRole('group', { name: '谁的感受' }).getByRole('button', { name: '我', exact: true }).click();
  await sheet2.getByRole('button', { name: '清除评价' }).click();
  await page.getByRole('dialog', { name: '清除这条评价？' }).getByRole('button', { name: '清除评价' }).click();
  await expect(fish.getByText('两人都喜欢')).toHaveCount(0);
  await expect(fish.getByText('未评 1')).toBeVisible();

  // 菜品 ⋯ → 独立编辑页
  await fish.getByRole('button', { name: '清蒸鱼 的更多操作' }).click();
  await page.getByRole('dialog', { name: '菜品操作' }).getByRole('button', { name: '编辑菜品' }).click();
  await expect(page).toHaveURL(/\/dishes\/[^/]+\/edit$/);
  const dishEdit = page.locator('form.card.restaurant-form');
  await dishEdit.getByLabel('规格/份量（可选）').fill('大份');
  await dishEdit.getByRole('button', { name: '自定义' }).click();
  const dishTagDialog = page.getByRole('dialog', { name: '添加自定义标签' });
  await dishTagDialog.getByLabel('标签名').fill('微辣');
  await dishTagDialog.getByRole('button', { name: '确认' }).click();
  await expect(dishEdit.getByRole('button', { name: '微辣' })).toBeVisible();
  await dishEdit.getByRole('button', { name: '保存菜品' }).click();
  await expect(page.getByRole('heading', { name: '测试小馆', level: 1 })).toBeVisible();
  await expect(page.getByText('已保存「清蒸鱼」')).toBeVisible();
  await expect(page.locator('.dish-row', { hasText: '清蒸鱼' }).getByText('（大份）')).toBeVisible();

  // 店铺 ⋯ → 整页编辑 + 未保存守卫
  await page.locator('.page-head').getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('dialog', { name: '店铺操作' }).getByRole('button', { name: '编辑店铺' }).click();
  await expect(page).toHaveURL(/\/restaurants\/[^/]+\/edit$/);
  const editShop = page.locator('form.card.restaurant-form');
  await editShop.getByRole('button', { name: /品牌与分类标签/ }).click();
  await editShop.getByLabel('品牌（可选）').fill('同一品牌');
  await nav(page, '店铺').click();
  await expect(page.getByRole('dialog', { name: '放弃修改？' })).toBeVisible();
  await page.getByRole('button', { name: '继续编辑' }).click();
  await expect(editShop).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog', { name: '放弃修改？' })).toBeVisible();
  await page.getByRole('button', { name: '继续编辑' }).click();
  await editShop.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('品牌 · 同一品牌')).toBeVisible();

  // 归档走动作面板 + 确认弹窗，提示里可撤销
  await page.locator('.page-head').getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('dialog', { name: '店铺操作' }).getByRole('button', { name: '归档' }).click();
  await page.getByRole('dialog', { name: '归档这家店？' }).getByRole('button', { name: '归档' }).click();
  await expect(page.getByText('已归档这家店')).toBeVisible();
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(page.getByText('已恢复')).toBeVisible();
  await expect(page.locator('.page-head').getByText('已归档')).toHaveCount(0);

  await nav(page, '店铺').click();
  await page.locator('.shop-toolbar').getByRole('button', { name: '添加店铺' }).click();
  const chainForm = page.locator('form.card.restaurant-form');
  await chainForm.getByLabel('店名').fill('品牌二店');
  await chainForm.getByRole('button', { name: /品牌与分类标签/ }).click();
  await chainForm.getByLabel('品牌（可选）').fill('同一品牌');
  await chainForm.getByRole('button', { name: '自定义' }).click();
  const customTagDialog = page.getByRole('dialog', { name: '添加自定义标签' });
  await customTagDialog.getByLabel('标签名').fill('下雨想吃');
  await customTagDialog.getByRole('button', { name: '确认' }).click();
  await expect(customTagDialog).toHaveCount(0);
  await expect(chainForm.getByRole('button', { name: '下雨想吃' })).toBeVisible();
  await chainForm.getByRole('button', { name: '自定义' }).click();
  await customTagDialog.getByLabel('标签名').fill('不要这个');
  await customTagDialog.getByRole('button', { name: '取消' }).click();
  await expect(chainForm.getByRole('button', { name: '不要这个' })).toHaveCount(0);
  await expect(chainForm.getByText(/会和 1 家分店共享/)).toBeVisible();
  await chainForm.getByRole('button', { name: '添加店铺' }).click();
  await expect(page.getByRole('heading', { name: '品牌二店', level: 1 })).toBeVisible();
  await expect(page.getByText('品牌 · 同一品牌')).toBeVisible();
  await expect(page.locator('.dish-row', { hasText: '清蒸鱼' })).toBeVisible();
  await expect(page.getByText('还没有店铺评价。')).toBeVisible();
  await noHorizontalOverflow(page);

  await nav(page, '店铺').click();
  await page.locator('.shop-toolbar').getByRole('button', { name: '添加店铺' }).click();
  const wishForm = page.locator('form.card.restaurant-form');
  await wishForm.getByLabel('店名').fill('下次去');
  await wishForm.getByRole('switch', { name: /还没去过/ }).click();
  await expect(wishForm.getByLabel('人均（元）')).toHaveCount(0);
  await expect(wishForm.getByText('待探店建议填写地址，方便下次去找。')).toBeVisible();
  await wishForm.getByRole('button', { name: '添加店铺' }).click();
  await expect(page.getByRole('heading', { name: '下次去', level: 1 })).toBeVisible();
  await expect(page.getByText('待探店')).toBeVisible();
  await nav(page, '吃什么').click();
  await expect(page.locator('.result', { hasText: '下次去' }).getByText('待探店')).toBeVisible();
  await nav(page, '店铺').click();
  const wishlist = page.getByRole('region', { name: '待探店' });
  await expect(wishlist).toContainText('下次去');
  await expect(wishlist.getByText('还没填地址')).toBeVisible();
  await wishlist.getByRole('button', { name: '补充地址' }).click();
  const wishEdit = page.locator('form.card.restaurant-form');
  await expect(wishEdit).toBeVisible();
  await expect(page.getByText('还没填地址；填好后保存，待探店状态会保留。')).toBeVisible();
  await wishEdit.getByLabel('店铺地址').fill('下次路 9 号');
  await wishEdit.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('下次路 9 号')).toBeVisible();
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('button', { name: '标记已吃过' }).click();
  await page.getByRole('button', { name: '更多操作' }).click();
  await expect(page.getByRole('button', { name: '改为待探店' })).toBeVisible();
  await page.keyboard.press('Escape');
  await nav(page, '店铺').click();
  await expect(page.getByRole('region', { name: '待探店' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '下次去', level: 2 })).toBeVisible();

  await nav(page, '我的').click();
  await page.getByRole('link', { name: '人物与标签' }).click();
  const peopleCard2 = page.getByRole('region', { name: '人物' });
  await peopleCard2.getByLabel('新人物名字').fill('同事');
  await peopleCard2.getByRole('button', { name: '添加' }).click();
  await expect(peopleCard2.getByText('同事')).toBeVisible();
  await nav(page, '店铺').click();
  await page.getByRole('link', { name: /测试小馆/ }).click();
  await expect(page.getByRole('heading', { name: '测试小馆', level: 1 })).toBeVisible();
  await expect(page.getByText('点餐码', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '添加菜品' }).click();
  await page.locator('form.compact-add').getByLabel('菜名').fill('白灼菜心');
  await page.locator('form.compact-add').getByRole('button', { name: '添加这道菜' }).click();
  const newDish = page.locator('.dish-row', { hasText: '白灼菜心' });
  await expect(newDish).toBeVisible();
  await newDish.getByRole('button', { name: '评价' }).click();
  const sheet3 = page.getByRole('dialog', { name: /评价：/ });
  await sheet3.getByRole('group', { name: '谁的感受' }).getByRole('button', { name: '小宝', exact: true }).click();
  await sheet3.getByRole('group', { name: '小宝的感受' }).getByRole('button', { name: '喜欢', exact: true }).click();
  await sheet3.getByLabel('一句话（可选）').fill('很脆');
  await sheet3.getByRole('button', { name: '保存评价' }).click();
  await expect(newDish.getByText('小宝：很脆')).toBeVisible();
  await expect(newDish.getByText('未评 1')).toBeVisible();
  await noHorizontalOverflow(page);

  await nav(page, '店铺').click();
  await expect(page.locator('img.result-cover')).toBeVisible();
  const search = page.getByLabel('搜索店铺');
  await search.fill('测试');
  await expect(page.getByRole('heading', { name: '测试小馆', level: 2 })).toBeVisible();
  await search.fill('不存在');
  await expect(page.getByText('没有找到店铺')).toBeVisible();
  await search.fill('');
  await expect(page.getByRole('heading', { name: '测试小馆', level: 2 })).toBeVisible();

  await nav(page, '吃什么').click();
  await expect(page.locator('img.result-cover').first()).toBeVisible();
  // 筛选折叠成一行，展开后才有预算和状态
  await expect(page.getByRole('group', { name: '预算' })).toHaveCount(0);
  await page.getByRole('button', { name: '筛选' }).click();
  await page.getByRole('group', { name: '预算' }).getByRole('button', { name: '100 以内' }).click();
  await page.getByRole('group', { name: '探店状态' }).getByRole('button', { name: '去过的' }).click();
  await page.getByRole('button', { name: '收起筛选' }).click();
  await expect(page.getByRole('button', { name: /筛选（2）/ })).toBeVisible();

  await nav(page, '我的').click();
  await page.getByRole('link', { name: '分享管理' }).click();
  await page.getByRole('button', { name: '新建分享' }).click();
  const shareSheet = page.getByRole('dialog', { name: '新建分享' });
  await shareSheet.getByLabel('分享标题').fill('测试分享');
  await shareSheet.getByRole('group', { name: '选择店铺' }).getByRole('button', { name: '测试小馆' }).click();
  await shareSheet.getByRole('button', { name: '生成分享' }).click();
  await expect(shareSheet).toHaveCount(0);
  await expect(page.getByText('已生成「测试分享」。')).toBeVisible();
  await page.getByRole('button', { name: '复制链接' }).first().click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const publicPage = await ctx.newPage();
  await publicPage.goto(link);
  await expect(publicPage.getByRole('heading', { name: '测试分享' })).toBeVisible();
  await expect(publicPage.getByText('测试小馆')).toBeVisible();
  await expect(publicPage.locator('.share-cover')).toBeVisible();

  await nav(page, '我的').click();
  await page.getByRole('link', { name: '家庭管理' }).click();
  await expect(page.getByRole('heading', { name: '家庭', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '生成家庭邀请链接' }).click();
  await page.getByRole('button', { name: '复制邀请链接' }).click();
  const invite = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto(invite);
  await expect(page.getByRole('heading', { name: '加入家庭' })).toBeVisible();
  await page.getByRole('button', { name: '退出后注册新账号' }).click();
  await expect(page.getByRole('heading', { name: '加入家庭' })).toBeVisible();
  await page.getByLabel('用户名').fill('friend_e2e');
  await page.getByLabel('密码').fill('friend-password-123');
  await page.getByRole('button', { name: '注册并登录' }).click();
  await expect(page.getByRole('heading', { name: '今天吃什么' })).toBeVisible();
  await expect(page.getByText('测试小馆')).toBeVisible();
  await nav(page, '我的').click();
  await page.getByRole('link', { name: '家庭管理' }).click();
  await expect(page.getByText('2 人')).toBeVisible();
  await expect(page.getByText('e2e_owner')).toBeVisible();
  await expect(page.getByText('friend_e2e')).toBeVisible();

  await nav(page, '吃什么').click();
  await page.getByRole('group', { name: '查看方式' }).getByRole('button', { name: '地图' }).click();
  await expect(page.getByRole('group', { name: '搜索地图店铺' })).toBeVisible();
  await expect(page.getByLabel('地图搜索店名')).toBeVisible();
  await expect(page.getByRole('button', { name: '搜索店铺' })).toBeVisible();
  await expect(page.getByText('城市或区域')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '我附近' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '显示全部标记' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '更多地点' })).toHaveCount(0);
  await noHorizontalOverflow(page);

  expect(errors).toEqual([]);
  await ctx.close();
});
