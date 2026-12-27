/**
 * 给哔哩哔哩 Toy 打的包（npm run toy）和网页版的差别：
 * TOY     平台不许玩家自填昵称、限制自由输入，所以没有名字框，也不交换影子代码
 * SPOKEN  带不带录好的人声。包里有音频文件需要账号开通“音视频上传”，没开通就用不带人声的包
 */
export const TOY = import.meta.env.MODE === 'toy' || import.meta.env.MODE === 'toy-mute';
export const SPOKEN = import.meta.env.MODE !== 'toy-mute';
