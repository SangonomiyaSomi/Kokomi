// 珊瑚宫心海的性格参数（原版 personality 四维，0–100）。
// 心海：温柔而直率（不嘴硬）；习惯独处但亲近在意的人（独立、不黏人）；
// 容易累、爱偷闲和午睡（慵懒，“能量不足”）；说话温和、有分寸（话量适中）。
// traits 仍通过 renderPersona / briefOf 的阈值模板进入提示词：
// <=30 取反向性格句，>=70 取正向性格句，中间值不写；lazy 还影响午睡、早餐与精力消耗。
export const KOKOMI_TRAITS: Readonly<Record<string, number>> = {
  stubborn: 20,
  clingy: 40,
  lazy: 72,
  chatty: 45,
}
