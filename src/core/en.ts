/** 英文界面对照表：左边是源码里的中文原句，{0} 这类占位符两边要对上（tests/lang.test.ts 会检查） */
export const EN: Record<string, string> = {
  // ───────── 视角、武器 ─────────
  '近追尾': 'Chase', '远追尾': 'Far chase', '车内': 'Cockpit', '引擎盖': 'Hood', '电影': 'Cinematic', '航拍': 'Aerial', '右肩': 'Right shoulder', '左肩': 'Left shoulder', '拉远': 'Wide', '第一人称': 'First person',
  '手枪': 'Pistol', '冲锋枪': 'SMG', '霰弹枪': 'Shotgun',

  // ───────── 地名 ─────────
  '9 号环城高速': 'Route 9 Beltway', '环城高速': 'The Beltway', '西门互通': 'West Gate Interchange', '北郊互通': 'Northside Interchange', '南郊互通': 'Southside Interchange', '麦田互通': 'Wheatfield Interchange', '绿野互通': 'Greenfield Interchange',
  '西门互通匝道': 'West Gate Ramp', '北郊互通匝道': 'Northside Ramp', '南郊互通匝道': 'Southside Ramp', '麦田互通匝道': 'Wheatfield Ramp', '绿野互通匝道': 'Greenfield Ramp',
  '西环路': 'West Loop', '学院路': 'College Street', '中央大道': 'Central Avenue', '电台路': 'Radio Row', '联合路': 'Union Street', '北站街': 'North Station Street', '工业大道': 'Foundry Avenue', '枫树街': 'Maple Street', '自由大道': 'Liberty Avenue', '自由大道西': 'Liberty Avenue West', '体育场街': 'Stadium Street', '南门街': 'South Gate Street', '滨江大道': 'Riverside Drive',
  '染坊巷': 'Dyers Lane', '钟楼街': 'Clocktower Street', '石桥巷': 'Stonebridge Lane', '酒坊街': 'Brewery Street', '老城南街': 'Old Town South', '桶匠巷': 'Coopers Lane', '码头街': 'Wharf Street',
  '自由大桥': 'Liberty Bridge', '工业大桥': 'Foundry Bridge', '老铁桥': 'Old Iron Bridge', '河东路': 'East Bank Road', '绿野路': 'Greenfield Road', '镇东街': 'East Main Street', '谷仓路': 'Barn Road', '镇南街': 'South Main Street', '教堂路': 'Chapel Road', '果园路': 'Orchard Road', '麦田路': 'Wheatfield Road', '农场小道': 'Farm Track', '云岭盘山路': 'Cloud Ridge Pass', '北郊路': 'North Road', '南郊路': 'South Road',
  '中央区': 'Midtown', '老城': 'Old Town', '滨江': 'Riverside', '北站工业区': 'North Yards', '银水河': 'Silver River', '云岭': 'Cloud Ridge', '绿野镇': 'Greenfield', '麦田': 'Wheatfields', '河东': 'East Bank', '野地': 'Off road', '城外': 'Out of town',
  '南': 'south', '东南': 'southeast', '东': 'east', '东北': 'northeast', '北': 'north', '西北': 'northwest', '西': 'west', '西南': 'southwest',
  '宽阔的沿江大道，旁边就是自由大桥': 'A wide avenue by the water, right next to Liberty Bridge', '三车道，适合拉极速': 'Three lanes, made for top speed', '窄巷和急弯': 'Narrow lanes and tight corners', '连续发卡弯的盘山路': 'Hairpin after hairpin up the ridge', '乡道、农场小道和农田': 'Country roads, farm tracks and fields',

  // ───────── 车 ─────────
  '赤隼 GT': 'Kestrel GT', '云雀 L': 'Lark L', '野牛 X4': 'Bison X4', '疾风 650': 'Gale 650', '铁牛 V8': 'Ironhorn V8', '余晖 X': 'Afterglow X', '夜鹭 RS': 'Heron RS', '雷鬃 70': 'Thunder 70', '松貂 R': 'Marten R',
  '跑车': 'Sports car', '超跑': 'Supercar', '改装轿跑': 'Tuner coupe', '肌肉车': 'Muscle car', '小钢炮': 'Hot hatch', '旅行车': 'Wagon', '轿车': 'Sedan', '越野车': 'SUV', '摩托': 'Motorcycle', '皮卡': 'Pickup', '面包车': 'Van', '厢式货车': 'Box truck', '货车': 'Truck', '出租车': 'Taxi', '巡逻车': 'Patrol car', '警车': 'Police car', '追击车': 'Interceptor', '特警越野车': 'SWAT SUV', '装甲车': 'Armored truck',
  '前置后驱，长车头大马力。甩尾容易，收得住就飞快。': 'Front engine, rear drive, a long hood full of power. Slides easily; hold it together and it flies.',
  '中置发动机，贴地飞行。极速比谁都高，撞一下也比谁都疼。': 'Mid-engined and glued to the road. The highest top speed here, and the worst car to crash.',
  '宽体后驱，生来就是侧着走的，漂移最好上手。': 'Wide-body and rear-drive, born to go sideways. The easiest car to drift.',
  '老派后驱大马力，直线凶猛，弯里全靠手感。': 'Old-school rear-drive muscle. Brutal in a straight line; corners are up to you.',
  '前驱小车，轻巧灵活，窄巷里谁也追不上。': 'Light, nimble front-drive hatch. Nobody catches it in the back lanes.',
  '四驱，稳当顺手，混进车流里不显眼。': 'All-wheel drive, steady and easy. Blends right into traffic.',
  '四驱长行程悬挂，离开公路照样跑。': 'All-wheel drive with long-travel suspension. Keeps going when the road ends.',
  '车身窄、起步快，能钻进汽车进不去的缝。': 'Slim and quick off the line. Fits through gaps no car can.',
  '后驱大排量，最重也最耐撞，适合硬闯路障。': 'Rear-wheel drive, big engine. The heaviest and toughest one, built to smash roadblocks.',
  '黑色': 'black', '白色': 'white', '灰色': 'gray', '红色': 'red', '棕色': 'brown', '橙色': 'orange', '米色': 'beige', '黄色': 'yellow', '绿色': 'green', '青色': 'teal', '蓝色': 'blue', '紫色': 'purple',
  '一辆{0}{1}': 'a {0} {1}', '被抢的': 'stolen', '一辆车': 'a vehicle', '一名穿红夹克的人': 'a person in a red jacket',

  // ───────── 天气与时刻 ─────────
  '晴': 'Clear', '多云': 'Cloudy', '雨': 'Rain', '雷雨': 'Storm', '大雾': 'Fog', '清晨': 'Dawn', '正午': 'Noon', '傍晚': 'Dusk', '夜里': 'Night',

  // ───────── 加载 ─────────
  '准备中': 'Loading', '规划路网': 'Laying out the roads', '平整地形': 'Shaping the land', '绘制地表': 'Painting the ground', '铺设路面': 'Paving', '建造城区': 'Building the city', '种下树木': 'Planting trees', '整理场景': 'Tidying up', '装上物理': 'Adding physics', '叫人就位': 'Calling the cast', '编译画面': 'Compiling shaders',
  '这个浏览器打不开 3D 画面。请换用最新版 Chrome 或 Edge，并在浏览器设置里打开“硬件加速”。': 'This browser cannot show 3D graphics. Please use the latest Chrome or Edge with hardware acceleration turned on.',
  '启动失败：{0}': 'Failed to start: {0}',

  // ───────── 行车提示 ─────────
  '{0} 星': '{0} stars', '甩掉了': 'Escaped', '。按 R 换轮胎、修车': '. Press R for new tires and repairs', '爆胎': 'Flat tire', '{0} 个轮胎被地刺扎破，车会跑偏、跑不快': 'Spikes took out {0} tires. The car pulls to one side and slows down', '一个轮胎被地刺扎破': 'Spikes took out one tire',
  '前方{0}': '{0} ahead', '从缺口冲过去，或者绕道': 'Shoot the gap or find another way', '靠边躲开，压上去会爆胎': 'Swerve around them or lose your tires', '撞开缝隙，或者绕道': 'Smash through a gap or find another way', '装甲车封路，最好掉头': 'Armored trucks across the road. Better turn around',
  '检查站': 'Checkpoint', '地刺': 'Spike strip', '路障': 'Roadblock', '封锁线': 'Full blockade',
  '视角：{0}': 'Camera: {0}', '警笛开': 'Siren on', '警笛关': 'Siren off', '车灯开': 'Lights on', '关了车灯，警察更难发现你': 'Lights off. Harder for the police to spot you',
  '被追捕时，得自己找车': 'You have to find your own car during a chase', '被追捕时，先停下来才能回到路上': 'Stop first. You cannot reset while the police are after you',
  '有点卡，画质已调到“{0}”，可以在暂停菜单里改': 'Running slow, so graphics were set to {0}. You can change this in the pause menu',
  '警察正盯着你，先甩开再来修车': 'The police are watching. Lose them before you repair', '修好了': 'Repaired', '车身换了颜色，警察一时认不出来': 'New paint. The police will not recognize you for a while', '车况恢复如新': 'Good as new', '车况不好了，开到地图上有扳手的地方能修，还会换个颜色': 'Your car is in bad shape. Wrench icons on the map repair it and change its color',
  '车掉进水里了': 'Your car is in the water', '车沉了，先游上岸': 'The car sank. Swim ashore', '车翻了，按 F 爬出来': 'You rolled it. Press F to climb out', '车着火了': 'Your car is on fire', '按 F 下车跑开，{0} 秒后会爆炸': 'Press F, get out and run. It blows up in {0} seconds',
  '狙击手瞄准': 'Sniper aiming', '躲到遮挡下，或者突然变向': 'Get under cover or change direction', '急转弯，或者开进桥下、树荫里': 'Turn hard, or get under a bridge or trees',

  // ───────── 直播 ─────────
  '直播小窗打开': 'Live feed on', '新闻直播打开，直升机到场后开播': 'Live news on. It starts when the helicopter arrives', '新闻直升机还没到，2 星以上才会来': 'The news helicopter is not here yet. It comes at 2 stars', '直播全屏，按 N 关掉': 'Full screen. Press N to close', '直播关掉了，按 N 再打开': 'Live feed off. Press N to bring it back',
  '河湾新闻': 'BAY NEWS 8', '直播': 'LIVE', '河湾新闻直播': 'Bay News 8 live', '关掉': 'Close', '全屏': 'Full screen',

  // ───────── 步行 ─────────
  '没子弹了，去捡警察掉的枪': 'Out of ammo. Pick up a gun the police dropped', '这里开不了车门': 'You cannot open the door here', '身边没有能躲的东西': 'Nothing to hide behind here', '轮胎被打穿，车会跑偏': 'Tire shot out. The car pulls to one side', '狙击手打穿了轮胎，按 R 之前先甩开他们': 'A sniper hit your tire. Lose them before you press R',
  '{0}子弹 +{1}': '{0} ammo +{1}', '捡到{0}，滚轮切换': 'Picked up: {0}. Scroll to switch', '藏在树丛里': 'Hidden in the bushes', '混在路人里': 'Blending in with the crowd', '在水里': 'In the water', '躲在掩体后': 'Behind cover', '压低身子': 'Keeping low',
  '推开警察': 'Shove the officer', '上车': 'Get in', '开走{0}': 'Take the {0}', '抢这辆{0}': 'Steal this {0}', '偷这辆{0}': 'Steal this {0}', '离开掩体': 'Leave cover', '蹲进树丛躲起来': 'Crouch into the bushes', '躲到掩体后': 'Take cover',

  // ───────── 警方 ─────────
  '巡逻车出动': 'Patrol cars on the way', '前方设检查站': 'Checkpoint being set up', '追击车加入，路面放地刺': 'Interceptors join, spikes on the road', '特警封路': 'SWAT closes the roads', '全城封锁，装甲车出动': 'City lockdown, armored trucks out',
  '指挥中心': 'Dispatch', '巡逻单位': 'Unit 12', '特警指挥': 'SWAT', '空警一号': 'Air One', '{0}：{1}': '{0}: {1}', '{0}，': '{0}. ', '在{0}。': ' On {0}.', '指挥中心：{0}沿{1}向{2}逃窜。': 'Dispatch: {0}, heading {2} on {1}.', '指挥中心：{0}向{1}逃窜。': 'Dispatch: {0}, heading {1}.',
  '警察认不出你现在的样子': 'The police do not recognize you', '警察在找你，离开红圈更快脱身': 'They are searching. Leave the red circle to escape sooner', '已出搜索圈，别被看见': 'Outside the search area. Stay out of sight', '直升机盯着你，躲到桥下或树荫里': 'The helicopter has you. Get under a bridge or trees', '警察盯上你了': 'The police are on you',
  '被抓住了，按 E 推开': 'Grabbed! Press E to shove', '被围住了，快冲出去': 'Boxed in! Break out', '着火': 'Fire', '正在修车、换漆': 'Repairing and repainting', '换弹中': 'Reloading', '有警察起疑，快躲开': 'An officer is getting suspicious. Move',

  // ───────── 新闻标题 ─────────
  '警方正在追截{0}': 'Police chasing {0}', '{0}发生警匪追逐': 'Police chase in {0}', '检查站已设立': 'Checkpoint set up', '特警出动封路': 'SWAT closing roads', '全城封锁，装甲车上路': 'City lockdown, armored trucks out', '{0}前方有检查站': 'Checkpoint ahead on {0}', '检查站就在前方': 'Checkpoint dead ahead', '前方路面有地刺': 'Spike strip on the road ahead', '警方放下地刺': 'Police deploy spikes', '警车横在路中间': 'Police cars across the road', '装甲车封死路面': 'Armored trucks seal the road',
  '{0}冲过警方关卡': '{0} breaks through police line', '嫌疑人': 'Suspect', '车辆': 'Vehicle', '关卡被冲破': 'Roadblock breached', '轮胎被扎破，车还在跑': 'Tires gone, still driving', '目标车辆爆胎': 'Suspect vehicle has a flat', '嫌疑人弃车逃跑': 'Suspect flees on foot', '嫌疑人下车步行': 'Suspect now on foot', '嫌疑人抢走{0}': 'Suspect steals {0}', '嫌疑人换乘{0}': 'Suspect switches to {0}', '嫌疑人抢车再逃': 'Suspect steals another car',
  '{0}附近传出枪声': 'Shots fired near {0}', '现场发生交火': 'Gunfire at the scene', '有警察受伤': 'Officer injured', '{0}发生爆炸': 'Explosion on {0}', '现场有车辆爆炸起火': 'Vehicle explodes at the scene', '目标车辆起火': 'Suspect vehicle on fire', '一辆警车报废': 'Police car wrecked', '警车退出追捕': 'Police car out of the chase', '{0}发生碰撞': 'Crash on {0}', '目标车辆发生剧烈碰撞': 'Suspect vehicle in heavy crash',
  '警方失去目标': 'Police lose the suspect', '警方在{0}搜索': 'Police searching {0}', '警方重新发现目标': 'Suspect found again', '嫌疑人成功脱身': 'Suspect gets away', '嫌疑人被捕': 'Suspect arrested', '嫌疑人中弹倒地': 'Suspect shot', '车辆冲进银水河': 'Vehicle plunges into Silver River', '警用直升机加入追捕': 'Police helicopter joins the chase', '警用直升机中弹撤离': 'Police helicopter hit, pulling back', '本台直升机遭到射击': 'Our helicopter is under fire',
  '时速超过{0}公里': 'Speeds over {0} km/h', '车辆腾空飞起': 'Vehicle goes airborne', '车辆飞离路面': 'Vehicle leaves the ground', '目标沿{0}向{1}行驶': 'Suspect heading {1} on {0}', '{0}辆警车紧追不放': '{0} police cars in pursuit', '追逐已持续{0}分钟': 'Chase enters minute {0}', '嫌疑人在{0}附近步行': 'Suspect on foot near {0}', '目标车辆停下来了': 'Suspect vehicle has stopped', '目标暂时离开镜头': 'Suspect out of camera view', '警方提醒市民避让': 'Police ask drivers to stay clear',
  '环城高速北郊互通出口车流缓慢，请提前变道': 'Slow traffic at the Beltway Northside exit, change lanes early', '绿野镇小麦开镰，今年产量比去年多一成': 'Greenfield starts the wheat harvest, up ten percent on last year', '自由大桥今晚例行检修，双向各留一条车道': 'Liberty Bridge down to one lane each way tonight for maintenance', '云岭盘山路多急弯，司机请减速': 'Drivers urged to slow down on Cloud Ridge Pass', '北站工业区明天上午停水检修': 'Water off in North Yards tomorrow morning for repairs',
  '滨江大道夜跑活动报名截止到周五': 'Riverside night run: sign-ups close Friday', '老城啤酒节周末开幕，三条街步行': 'Old Town beer festival opens this weekend, three streets car-free', '银水河水位平稳，渡轮正常开行': 'Silver River level steady, ferries running as normal', '麦田互通新增两台测速仪': 'Two new speed cameras at Wheatfield Interchange', '中央公园湖边栈道修好，今天开放': 'Central Park lakeside boardwalk reopens today', '{0}突发警匪追逐，警方提醒市民避让': 'Police chase in {0}. Police ask the public to stay clear',

  // ───────── 选车与设置 ─────────
  '{0} 分 {1} 秒': '{0} min {1} s', '自由驾驶，不惹事就没人管': 'Free drive. Behave and nobody cares', '两辆巡逻车跟着你': 'Two patrol cars behind you', '三辆巡逻车，前方有检查站': 'Three patrol cars and a checkpoint', '追击车加入，路上有地刺': 'Interceptors and spike strips', '特警封路，会主动撞你': 'SWAT roadblocks. They will ram you',
  '油门 / 刹车、倒车': 'Throttle / brake, reverse', '转向': 'Steer', '空格': 'Space', '手刹甩尾': 'Handbrake', '下车': 'Get out', '切换视角': 'Camera', '看后面': 'Look back', '回到路上、修车': 'Back to road, repair', '地图': 'Map', '喇叭、警笛': 'Horn, siren', '新闻直播：小窗、全屏、关': 'Live news: small, full, off', '车灯（夜里关灯不容易被发现）': 'Lights (dark is harder to spot at night)',
  '走动': 'Move', '冲刺': 'Sprint', '上车、抢车': 'Enter or steal a car', '右键': 'RMB', '瞄准': 'Aim', '左键': 'LMB', '开火': 'Fire', '贴住掩体': 'Take cover', '蹲下': 'Crouch', '跳、翻越': 'Jump, vault', '换弹': 'Reload', '滚轮': 'Scroll', '换枪': 'Switch gun', '推开': 'Shove', '换肩、拉远': 'Shoulder, zoom out',
  '开车：RT 油门，LT 刹车，左摇杆转向，A 手刹，Y 下车，B 视角，X 回到路上，方向键下切换直播。': 'Driving: RT throttle, LT brake, left stick steer, A handbrake, Y get out, B camera, X back to road, D-pad down live news.',
  '步行：LT 瞄准，RT 开火，按下左摇杆冲刺，A 跳，B 蹲，X 换弹，Y 上车，LB 掩体，RB 换枪，方向键上推开。': 'On foot: LT aim, RT fire, click left stick to sprint, A jump, B crouch, X reload, Y enter car, LB cover, RB switch gun, D-pad up shove.',
  '车身颜色': 'Paint', '全图': 'Full map', '出发地点': 'Start location', '选择载具': 'Choose a vehicle', '开车': 'Drive', '极速': 'Top speed', '加速': 'Acceleration', '操控': 'Handling', '耐撞': 'Toughness', '退出游戏': 'Quit', '目前需要键盘或手柄，手机触屏还不能开车': 'Needs a keyboard or gamepad. Touch controls are not supported yet', '从哪里出发': 'Where to start', '时间': 'Time', '天气': 'Weather', '开局星级': 'Starting stars', '颜色 {0}': 'Color {0}',
  '逃了 {0}，{1} 公里，最高 {2} 星': 'Ran for {0}, {1} km, up to {2} stars', '这一局结束': 'Game over', '再来一次': 'Try again', '换车、换地点': 'Change car or place', '被捕': 'Busted', '倒下了': 'Wasted', '逃了多久': 'Time on the run', '跑了多远': 'Distance', '{0} 公里': '{0} km', '最高星级': 'Top stars', '报废警车': 'Police cars wrecked', '{0} 辆': '{0}', '放倒警察': 'Officers downed', '{0} 人': '{0}',
  '低': 'Low', '中': 'Medium', '高': 'High', '画质': 'Graphics', '暂停': 'Paused', '继续': 'Resume', '回到路上': 'Back to road', '设置': 'Settings', 'F11 也可以': 'F11 also works', '自动调节清晰度': 'Adaptive resolution', '卡顿时降低分辨率，还不够就换低一档画质': 'Lowers resolution when slow, then drops one quality level', '音量': 'Volume', '鼠标灵敏度': 'Mouse sensitivity', '上下反转': 'Invert Y', '镜头震动': 'Camera shake', '时间和天气会变': 'Time and weather change', '关掉就一直停在出发时的样子': 'Off keeps them as chosen', '新闻直播': 'Live news', '2 星起有新闻直升机跟拍，按 N 放大': 'A news helicopter follows you from 2 stars. N enlarges it', '人声配音': 'Voices', '播音员、电台、警察和路人的说话声': 'News anchor, police radio, officers and passers-by (Chinese audio)', '显示帧率': 'Show frame rate', '步行': 'On foot', '被追捕时不能传送，按 M 关闭': 'No fast travel during a chase. M closes', '点红色地名直接过去，按 M 关闭': 'Click a red place name to go there. M closes', '小地图': 'Minimap',

  // ───────── 电台台词 ─────────
  '有车辆拒绝停车，附近单位去看一下。': 'Vehicle refusing to stop. Nearest unit, check it out.', '请求增援，前方路口准备设检查站。': 'Requesting backup. Setting up a checkpoint at the next intersection.', '追击车出动，准许主动撞停。': 'Interceptors rolling. You are cleared to ram.', '特警上路，准备封锁路口。': 'SWAT en route. Get ready to close the intersections.', '全城封锁！装甲车出动，务必把人拦下！': 'City lockdown! Armored trucks out. Stop them at all costs!',
  '目标丢失。各单位，在最后目击点周围展开搜索。': 'Suspect lost. All units, search around the last known position.', '跟丢了？把周边几条街全部排查一遍。': 'Lost them? Sweep every street around there.', '搜索结束，各单位恢复巡逻。': 'Search called off. All units resume patrol.', '空警一号已起飞，赶往现场。': 'Air One is up and on the way.', '设检查站，把车拦下来。': 'Set up a checkpoint. Stop that car.', '路障就位，不要放过去。': 'Roadblock in place. Nobody gets through.',
  '发现目标！继续追！': 'Suspect in sight! Keep on them!', '看到他了！就在前面！': 'I see them! Right ahead!', '地刺铺好了，把他往这边赶！': 'Spikes are down. Push them this way!', '他冲过去了！关卡没拦住！': 'They broke through! The block did not hold!', '我们撞车了，动不了，请求支援！': 'We crashed. Cannot move. Need backup!', '有人中枪！快叫救护车！': 'Officer hit! Get an ambulance!', '全线封锁，装甲车给我顶住！': 'Seal the line. Armor, hold your ground!',
  '目标从视野里消失，打开探照灯搜索。': 'Lost visual. Searching with the spotlight.', '目标在步行，灯光已经锁住他了。': 'Suspect on foot. The light is on them.', '目标停下了，地面单位可以靠上去。': 'Suspect stopped. Ground units, move in.', '目标就在我正下方，地面单位跟紧。': 'Suspect right below me. Ground units, stay close.', '他车速很快，前面的单位准备拦截。': 'They are moving fast. Units ahead, get ready.', '机身中弹！液压报警，我们先撤！': 'We are hit! Hydraulics warning. Pulling out!', '油量不足，返航加油，地面单位继续跟。': 'Low on fuel. Heading back. Ground units, stay on them.',
  // ───────── 赛车 ─────────
  '语言': 'Language', '有人在街上飙车！附近单位马上拦截！': 'Street racers on the move! All nearby units, intercept!', '琥珀色调': 'Amber grade', '像老式街头赛车片，偏暖、反差大': 'Warm and contrasty, like an old street racing film',
  '追逐': 'Pursuit', '赛车': 'Racing', '玩法': 'Game mode', '匹配': 'Find race', '氮气（赛车时，或装了氮气）': 'Nitro (races, or if fitted)',
  '影子赛': 'Ghost race', '和谁比': 'Against', '名字': 'Name', '你的名字': 'Your name', '自己的最好成绩 {0}': 'My best {0}', '还没有自己的影子，先跑一次': 'No ghost yet. Set a time first', '朋友的影子': "Friend's ghost", '你的影子': 'Your ghost', '朋友': 'your friend', '出发': 'Go',
  '把朋友的影子代码粘贴到这里': "Paste a friend's ghost code here", '这段代码不完整，请让朋友重新复制': 'That code is incomplete. Ask your friend to copy it again', '收到{0}的影子：{1} {2}': 'Got a ghost from {0}: {1} {2}', '删掉这个影子': 'Delete this ghost', '复制我的影子': 'Copy my ghost', '复制这次的影子': 'Copy this ghost', '复制影子代码': 'Copy ghost code', '按 Ctrl+C 复制下面的代码，发给朋友': 'Press Ctrl+C to copy the code below, then send it to a friend', '关闭': 'Close', '影子代码已复制，发给朋友粘贴就能比': 'Ghost code copied. Send it to a friend to paste',
  '奖金 {0}': 'Cash {0}', '奖金 {0}，路上没有车和警察': 'Cash {0}. No traffic, no police', '奖金 +{0}': 'Prize +{0}', '跑完了': 'Finished', '赢了影子': 'You beat the ghost', '输给影子': 'The ghost won', '新纪录，影子已更新': 'New record, ghost updated', '已录下你的影子，再跑一次就能和它比': 'Ghost recorded. Run again to race it',
  '改装': 'Tune', '改装车库': 'Tuning garage', '满级': 'Maxed', '{0}，已满级': '{0}, fully upgraded', '升级{0}，{1}': 'Upgrade {0}, {1}', '发动机': 'Engine', '轮胎': 'Tires', '避震': 'Suspension', '刹车': 'Brakes', '加固车身': 'Reinforced body',
  '加速更猛，极速更高': 'Harder launch, higher top speed', '抓地更牢，弯里更快': 'More grip, faster corners', '更低更硬，少侧倾': 'Lower, stiffer, less roll', '刹得更短': 'Shorter braking', '罐子更大，追逐也能用': 'Bigger tank, works in pursuits', '更耐撞、更耐打': 'Takes more hits',
  '轮毂': 'Wheels', '轮毂颜色': 'Wheel color', '尾翼': 'Wing', '五辐': '5-spoke', '双五辐': 'Twin 5', '十辐': '10-spoke', '网状': 'Mesh', '深碗': 'Deep dish', '涡轮': 'Turbine', '原厂': 'Stock', '拆掉': 'Removed', '赛道大尾翼': 'Track wing',
  '奖金来自比赛、破影子纪录和甩掉警察。外观随便换，不花钱': 'Earn cash by racing, beating your ghost, and losing the police. Looks are free to change',
  '重新开始比赛': 'Restart race', '比赛路线，按 M 关闭': 'Race route. M closes', '开车：RT 油门，LT 刹车，左摇杆转向，A 手刹，RB 氮气，Y 下车，B 视角，X 回到路上，方向键下切换直播。': 'Driving: RT gas, LT brake, left stick steers, A handbrake, RB nitro, Y get out, B camera, X back to road, D-pad down live news.', '比赛中没有新闻直播': 'No live news during a race', '比赛中不能下车': 'You cannot leave the car during a race',
  '中央环线': 'Midtown Loop', '高楼之间的直角弯，刹车点决定胜负': 'Right angles between towers. Braking points decide it', '滨江冲刺': 'Riverside Sprint', '沿江全速推进，最后钻进老城窄巷': 'Flat out along the river, then into the old town alleys', '一整圈高速，拼尾流和氮气': 'One full lap of highway. Drafting and nitro win it',
  '绿野拉力': 'Greenfield Rally', '柏油和土路交替，车尾一直在滑': 'Tarmac, dirt and back again. The tail never settles', '云岭下山': 'Cloud Ridge', '翻过山顶，一路发卡弯冲到山脚': 'Over the summit, then hairpins all the way down', '横贯河湾': 'Cross Town',
  '高速、大桥、乡道、老城，全都要跑': 'Highway, bridge, country lanes and old town in one run', '老国王': 'Old King', '这座城的每个路口我都记得。你呢？': 'I remember every corner of this city. Do you?', '鎏金': 'Gilt', '黑冰': 'Black Ice',
  '时速二百八，方向盘只用两根手指。': '280 on the clock, two fingers on the wheel.', '黑曜石': 'Obsidian', '静电': 'Static', '路口就那么宽，看谁先松脚。': 'The junction is only so wide. Who lifts first?', '电光紫': 'Arc Violet',
  '回头弯': 'Switchback', '山上没有直线，也没有第二次机会。': 'No straights up here. No second chances either.', '深松石': 'Deep Teal', '喜鹊': 'Magpie', '我只收两样东西：车钥匙，和你的名次。': 'I collect two things: car keys, and your position.',
  '珍珠白': 'Pearl', '收费员': 'Toll Booth', '从我旁边过，是要交钱的。': 'Nobody gets past me for free.', '警示橙': 'Hazard Orange', '草垛': 'Haystack',
  '柏油路是给城里人开的。': 'Tarmac is for city folk.', '苔绿': 'Moss', '夜班': 'Night Shift', '下了班才是我的上班时间。': 'My shift starts when yours ends.', '午夜蓝': 'Midnight Blue',
  '拐角': 'Corner', '胶带': 'Duct Tape', '四号泵': 'Pump Four', '慢炖': 'Slow Cook', '红绿灯': 'Stoplight',
  '跳线': 'Jumper', '雨刷': 'Wiper', '单行道': 'One Way', '半箱油': 'Half Tank', '后视镜': 'Rearview',
  '小数点': 'Decimal', '旧地图': 'Old Map', '铁皮': 'Sheet Metal', '两点半': 'Two Thirty', '左舵': 'Left Hand',
  '纸杯': 'Paper Cup', '火花塞': 'Spark Plug', '安静': 'Quiet', '加长版': 'Extended Cut', '第七档': 'Seventh Gear',
  '空挡': 'Neutral', '路肩': 'Hard Shoulder', '短梯': 'Stepladder', '夜宵': 'Late Snack', '匹配赛': 'Quick race',
  '八人榜': 'The Eight', '比赛类型': 'Race type', '车手积分': 'Driver rating', '警察会来抓人': 'Police will show up', '氮气': 'Nitro',
  '{0} 圈，{1}': '{0} laps, {1}', '赢过': 'Beaten', '未解锁': 'Locked', '“{0}”': '"{0}"', '赢了送“{0}”车漆': 'Win to unlock the {0} paint',
  '最好成绩 {0}': 'Best time {0}', '还没有成绩': 'No time set yet', '未上榜': 'Unranked', '八人榜第 {0}': 'No. {0} of The Eight', '一对一': 'One on one',
  '取消': 'Cancel', '匹配对手': 'Finding opponents', '正在联系对方': 'Calling them out', '正在找电脑车手，{0} / {1}': 'Finding AI drivers, {0} of {1}', '人齐了，准备发车': 'Grid is full. Get ready',
  '成绩': 'Results', '积分 {0}（{1}）': 'Rating {0} ({1})', '换车、换赛道': 'Change car or track', '你': 'You', '最后一圈': 'Final lap',
  '第 {0} 圈': 'Lap {0}', '上一圈 {0}，最快': 'Last lap {0}, your best', '上一圈 {0}': 'Last lap {0}', '超过了{0}': 'Passed {0}', '被{0}超过': '{0} got past you',
  '{0}第 {1} 个冲线': '{0} finishes {1}', '擦身而过，氮气 +12%': 'Near miss, nitro +12%', '第一名': 'Winner', '第 {0} 名': '{0} place', '新纪录': 'New record',
  '你拿下了八人榜第 {0} 名，“{1}”车漆归你了': 'You take No. {0} on The Eight and the {1} paint', '。': '. ', '圈 {0} / {1}': 'Lap {0} / {1}', '剩 {0} 公里': '{0} km left', '离开赛道了': 'Off course',
  '按 R 回到赛道': 'Press R to return to the track', '方向反了': 'Wrong way', '掉头': 'Turn around',
  // ── 快艇、码头、巡逻艇 ──
  '巡逻艇来了': 'Police boat inbound', '河上也有警察，靠岸换车或者甩开它': 'There are cops on the river too. Land and switch cars, or outrun them',
  '一艘{0}{1}': 'a {0} {1}', '船沉了，先游上岸': 'The boat sank. Swim ashore', '搁浅了，倒车退回水里，或者按 R': 'You ran aground. Back off into the water, or press R',
  '河面': 'On the river', '开走这艘快艇': 'Take this speedboat', '上船': 'Get in the boat', '船着火了': 'The boat is on fire', '按 F 跳船，{0} 秒后会爆炸': 'Press F to jump. It blows in {0} seconds',
  '激流 22': 'Rapid 22', '快艇': 'speedboat', '两台船外机，贴着水面飞。河上没有红绿灯，也没有路障。': 'Twin outboards, skimming the water. No lights and no roadblocks out here.',
  '巡逻艇': 'Patrol boat', '警用巡逻艇': 'police boat',
  '北码头': 'North Pier', '滨江码头': 'Riverside Marina', '老城码头': 'Old Town Pier', '河东码头': 'Eastside Pier', '麦田码头': 'Harvest Pier',
};
