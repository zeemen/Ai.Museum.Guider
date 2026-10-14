/* 内置知识库兜底：云端不可达时展厅仍可无人值守运行。
 * 由 docs/knowledge_seed.json 生成，请勿手改；改内容请改种子再重新生成。
 */
window.GUIDE_SEED_FAQ = [
  {
    "faq_key": "faq-overview",
    "question": "这个馆主要展示什么",
    "answer": "华博文明博物馆是一座综合历史博物馆，共两层四个常设展厅，以青铜、陶瓷与丝路交流为主线。一层是青铜文明展厅和陶瓷之路展厅，二层是丝路交流展厅和数字体验区，序厅设有数字导览沙盘。想听哪一部分，我都可以细讲。",
    "variants": [
      "馆里有什么",
      "有什么展览",
      "介绍下这个馆",
      "主要看什么",
      "有什么好看的",
      "全馆概览",
      "这馆是干什么的",
      "馆里都看什么"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "museum.overview"
    ],
    "sort_order": 10,
    "enabled": true
  },
  {
    "faq_key": "faq-hours",
    "question": "开放时间是几点",
    "answer": "本馆周二至周日 9:00 到 17:00 开放，16:30 停止入馆，每周一闭馆，法定节假日除外。",
    "variants": [
      "几点开门",
      "几点闭馆",
      "什么时候开门",
      "营业时间",
      "今天开到几点",
      "周一开吗",
      "开馆时间"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "museum.hours"
    ],
    "sort_order": 11,
    "enabled": true
  },
  {
    "faq_key": "faq-ticket",
    "question": "门票怎么买",
    "answer": "本馆免费开放，不收门票，只需要在官方公众号提前一天实名预约，入馆时出示预约码就可以了。",
    "variants": [
      "要门票吗",
      "门票多少钱",
      "怎么预约",
      "需要预约吗",
      "免费吗",
      "要买票吗"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "museum.ticket"
    ],
    "sort_order": 12,
    "enabled": true
  },
  {
    "faq_key": "faq-address",
    "question": "展馆地址在哪里",
    "answer": "本馆地址是演示市文博大道 1 号，正门在序厅南侧。地铁 2 号线文博馆站 B 口步行约 300 米可到，门口有社会车辆停车场。",
    "variants": [
      "在哪里",
      "怎么去",
      "坐地铁怎么走",
      "地址",
      "停车方便吗",
      "有停车场吗"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "museum.address"
    ],
    "sort_order": 13,
    "enabled": true
  },
  {
    "faq_key": "faq-restroom",
    "question": "卫生间在哪里",
    "answer": "一层卫生间在序厅东侧走廊尽头，里面包含无障碍卫生间；二层卫生间在数字体验区北侧。导览地图上已经为您标出位置了。",
    "variants": [
      "洗手间在哪",
      "厕所在哪",
      "卫生间怎么走",
      "哪里有洗手间"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-wc-1f",
      "svc-wc-2f"
    ],
    "sort_order": 14,
    "enabled": true
  },
  {
    "faq_key": "faq-locker",
    "question": "行李可以寄存吗",
    "answer": "可以的，序厅西侧有免费自助寄存柜。大件行李请到东侧服务台联系工作人员帮您安置。",
    "variants": [
      "寄存处在哪",
      "有寄存柜吗",
      "包放哪里",
      "行李放哪",
      "包可以放哪",
      "放包的地方",
      "哪里放包",
      "小包能存吗"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-locker"
    ],
    "sort_order": 15,
    "enabled": true
  },
  {
    "faq_key": "faq-wheelchair",
    "question": "有轮椅或婴儿车吗",
    "answer": "序厅东侧服务台提供免费的轮椅和婴儿车租借，馆内有无障碍电梯直达二层，您可以放心参观。",
    "variants": [
      "轮椅租借",
      "婴儿车可以推进去吗",
      "无障碍设施",
      "有电梯吗"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-info",
      "svc-elevator"
    ],
    "sort_order": 16,
    "enabled": true
  },
  {
    "faq_key": "faq-baby",
    "question": "母婴室在哪里",
    "answer": "母婴室在一层卫生间旁边，也就是序厅东侧走廊尽头。",
    "variants": [
      "有母婴室吗",
      "哺乳室在哪",
      "喂奶的地方"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-baby"
    ],
    "sort_order": 17,
    "enabled": true
  },
  {
    "faq_key": "faq-water",
    "question": "哪里有饮水",
    "answer": "一层第一展厅入口旁和二层电梯厅各有一处直饮水点，二层休息区还有自动售货机。",
    "variants": [
      "直饮水在哪",
      "有热水吗",
      "接水的地方",
      "哪里有水喝"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-water",
      "svc-rest"
    ],
    "sort_order": 18,
    "enabled": true
  },
  {
    "faq_key": "faq-shop",
    "question": "文创商店在哪",
    "answer": "文创商店在一层出口通道旁，闭馆前 15 分钟停止结账。四羊方尊冰箱贴是最受欢迎的款。",
    "variants": [
      "纪念品在哪买",
      "礼品店",
      "文创在哪",
      "哪里买纪念品"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-shop"
    ],
    "sort_order": 19,
    "enabled": true
  },
  {
    "faq_key": "faq-photo",
    "question": "可以拍照吗",
    "answer": "馆内可以拍照留念，但请不要使用闪光灯和三脚架。部分特展展品有单独的禁拍标识，拍摄前留意一下就好。",
    "variants": [
      "能拍照吗",
      "可以摄影吗",
      "能开闪光灯吗",
      "可以录像吗"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "museum.rules"
    ],
    "sort_order": 20,
    "enabled": true
  },
  {
    "faq_key": "faq-dining",
    "question": "馆内有吃饭的地方吗",
    "answer": "馆内不设餐厅，二层休息区有自动售货机可以买饮品和简食。正门对面文博广场有餐饮区，出馆后可凭预约码当天再次入馆。",
    "variants": [
      "有餐厅吗",
      "可以吃饭吗",
      "有咖啡厅吗",
      "卖吃的在哪"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-rest"
    ],
    "sort_order": 21,
    "enabled": true
  },
  {
    "faq_key": "faq-guide-service",
    "question": "有讲解员吗",
    "answer": "本馆提供免费定时人工讲解，每天 10:30 和 14:30 各一场，在序厅集合。当然，现在您也可以直接问我，我会陪您走完全程。",
    "variants": [
      "有人工讲解吗",
      "讲解服务",
      "有导游吗",
      "需要讲解",
      "有讲解服务吗",
      "跟着谁看",
      "有人带着看吗"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-info"
    ],
    "sort_order": 22,
    "enabled": true
  },
  {
    "faq_key": "faq-english",
    "question": "有英文讲解吗",
    "answer": "目前馆内的智能导览以中文为主，英文版正在开发中。英文观众可以先到序厅东侧服务台领取英文导览手册。",
    "variants": [
      "english",
      "有外语讲解吗",
      "说英语吗",
      "外国朋友怎么参观"
    ],
    "category": "馆情服务",
    "intent": "qa",
    "refs": [
      "svc-info"
    ],
    "sort_order": 23,
    "enabled": true
  },
  {
    "faq_key": "faq-treasure",
    "question": "镇馆之宝是什么",
    "answer": "本馆的明星展品是第一展厅的四羊方尊（复制品），商代晚期青铜礼器的巅峰之作，肩部四角各铸一只卷角羊首。想听听它的故事吗？",
    "variants": [
      "最有名的展品",
      "必看展品",
      "有什么宝贝",
      "什么最值得看",
      "明星展品"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-A12"
    ],
    "sort_order": 30,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-A12",
    "question": "四羊方尊",
    "answer": "四羊方尊是商代晚期的青铜祭祀礼器，原件 1938 年出土于湖南宁乡，现藏于中国国家博物馆，本馆陈列的是一比一复制品。它最精彩的地方在于肩部四角各铸有一只卷角羊首，羊身与尊体巧妙融为一体，采用分铸再合铸的工艺，被誉为青铜铸造史上的神品。",
    "variants": [
      "四羊方尊",
      "方尊",
      "羊首青铜器",
      "四羊方尊是什么"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-A12"
    ],
    "sort_order": 31,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-A12-story",
    "question": "四羊方尊是怎么被发现的",
    "answer": "1938 年，湖南宁乡的农民在山腰种红薯时一锄头挖出了它。抗战期间它曾在转运途中被炸成二十多块，新中国成立后由文物修复专家历时数月拼接修复，几乎看不出伤痕，这段经历也让它成为文物保护史上的传奇。",
    "variants": [
      "四羊方尊的故事",
      "四羊方尊怎么来的",
      "方尊被发现",
      "讲讲方尊的来历",
      "方尊的故事",
      "方尊背后",
      "方尊背后的故事",
      "讲讲方尊",
      "方尊来历",
      "为什么要修"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-A12"
    ],
    "sort_order": 32,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-A15",
    "question": "兽面纹青铜鼎",
    "answer": "这件兽面纹青铜鼎铸造于西周早期，三足两耳，腹部以云雷纹衬底，主纹为庄重的兽面纹。鼎在周代是身份等级的象征，所谓天子九鼎、诸侯七鼎，列鼎制度是理解周代礼乐文明的一把钥匙。",
    "variants": [
      "青铜鼎",
      "兽面纹",
      "列鼎制度",
      "九鼎",
      "鼎有什么用"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-A15"
    ],
    "sort_order": 33,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-B03",
    "question": "青花缠枝莲纹梅瓶",
    "answer": "这件梅瓶出自明代永乐年间的景德镇官窑，以苏麻离青钴料绘缠枝莲纹，发色浓艳深沉，带有天然的铁锈斑点，被藏家视为青花瓷的黄金时代。苏麻离青是郑和下西洋时从西亚带回的钴料，后世再难仿出同样的效果。",
    "variants": [
      "青花瓷",
      "梅瓶",
      "永乐青花",
      "苏麻离青",
      "青花"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-B03"
    ],
    "sort_order": 34,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-B07",
    "question": "越窑青瓷莲花碗",
    "answer": "这件莲花碗烧造于五代时期，碗身作半开莲花状，釉色青绿莹润，属于越窑秘色瓷。唐代诗人陆龟蒙用九秋风露越窑开、夺得千峰翠色来形容它的釉色。秘色瓷的秘方失传千年，直到 1987 年法门寺地宫出土带账册的秘色瓷，人们才第一次确凿地知道什么是秘色。",
    "variants": [
      "青瓷",
      "莲花碗",
      "秘色瓷",
      "越窑"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-B07"
    ],
    "sort_order": 35,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-C05",
    "question": "胡人牵驼俑",
    "answer": "这组胡人牵驼俑为唐代三彩陶俑，胡人深目高鼻、身着翻领胡服，骆驼昂首嘶鸣、驼峰间满载丝绸与货囊，生动定格了唐代丝绸之路上粟特商队长途贩运的场景。一峰骆驼可载两百公斤货物，商队首领往往通晓多种语言。",
    "variants": [
      "唐三彩",
      "牵驼俑",
      "胡人俑",
      "骆驼俑",
      "骆驼"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-C05"
    ],
    "sort_order": 36,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-C08",
    "question": "鎏金银壶",
    "answer": "这件鎏金银壶具有典型的波斯萨珊王朝风格，壶身锤揲出人物故事图案，经丝绸之路传入中国。同类原件 1983 年出土于宁夏固原李贤墓，壶身图案被认为取材于古希腊特洛伊故事，一件器物串起了希腊、波斯与中国三大文明。",
    "variants": [
      "银壶",
      "鎏金银壶",
      "萨珊",
      "波斯银器",
      "丝绸之路的文物"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-C08"
    ],
    "sort_order": 37,
    "enabled": true
  },
  {
    "faq_key": "faq-exh-D01",
    "question": "沉浸式丝路光影秀",
    "answer": "光影秀位于二层数字体验区，采用 270 度环幕投影，每场约 10 分钟，整点开演。影片以一支驼队的旅程为线索，带观众穿越沙漠、绿洲、雪山与长安西市。",
    "variants": [
      "光影秀",
      "沉浸式投影",
      "数字体验区",
      "环幕",
      "数字展项"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-D01"
    ],
    "sort_order": 38,
    "enabled": true
  },
  {
    "faq_key": "faq-show-time",
    "question": "光影秀几点开始",
    "answer": "沉浸式丝路光影秀在二层数字体验区，整点开演，每场约 10 分钟，您可以掐着整点上去看。",
    "variants": [
      "光影秀时间",
      "投影几点演",
      "数字展项时间",
      "光影秀还有多久"
    ],
    "category": "展品知识",
    "intent": "qa",
    "refs": [
      "exh-D01"
    ],
    "sort_order": 39,
    "enabled": true
  },
  {
    "faq_key": "faq-duration",
    "question": "参观需要多长时间",
    "answer": "常规参观大约需要一小时。如果时间有限，我可以为您推荐一条 30 分钟的精华路线，需要吗？",
    "variants": [
      "逛完要多久",
      "大概玩多久",
      "要逛多久"
    ],
    "category": "参观导览",
    "intent": "guide",
    "refs": [
      "route-classic",
      "route-express"
    ],
    "sort_order": 50,
    "enabled": true
  },
  {
    "faq_key": "faq-route-classic",
    "question": "推荐一条完整参观路线",
    "answer": "经典全览线约 60 分钟：从序厅出发，先看一层的第一展厅青铜文明和第二展厅陶瓷之路，再乘无障碍电梯上二层看第三展厅丝路交流，最后在数字体验区看光影秀。适合第一次来、时间充裕的观众。",
    "variants": [
      "推荐路线",
      "怎么逛",
      "完整路线",
      "一小时路线",
      "参观顺序",
      "带我逛逛"
    ],
    "category": "参观导览",
    "intent": "guide",
    "refs": [
      "route-classic"
    ],
    "sort_order": 51,
    "enabled": true
  },
  {
    "faq_key": "faq-route-express",
    "question": "我只有半小时怎么逛",
    "answer": "精华半小时线：从序厅直接进第一展厅看镇馆之宝四羊方尊，然后乘电梯上二层赶最近一场光影秀，全程约 30 分钟。这条线只看最核心的两处，不绕路。",
    "variants": [
      "半小时怎么逛",
      "时间不够",
      "只有二十分钟",
      "精华路线",
      "赶时间",
      "时间紧怎么逛",
      "时间不多怎么逛",
      "快一点的路线",
      "时间紧张",
      "怎么快速看完"
    ],
    "category": "参观导览",
    "intent": "guide",
    "refs": [
      "route-express"
    ],
    "sort_order": 52,
    "enabled": true
  },
  {
    "faq_key": "faq-route-family",
    "question": "带孩子怎么逛",
    "answer": "亲子互动线约 45 分钟：建议先上二层数字体验区看沉浸式光影秀，小朋友最感兴趣；再回一层看陶瓷之路，互动性强、不容易累。馆内提供免费婴儿车租借。",
    "variants": [
      "带孩子怎么逛",
      "亲子路线",
      "小朋友看什么",
      "适合孩子"
    ],
    "category": "参观导览",
    "intent": "guide",
    "refs": [
      "route-family"
    ],
    "sort_order": 53,
    "enabled": true
  },
  {
    "faq_key": "faq-floor",
    "question": "各楼层怎么分布",
    "answer": "一层有青铜文明展厅在西侧、陶瓷之路展厅在东侧，二层有丝路交流展厅在西侧、数字体验区在东侧。序厅正北有无障碍电梯直达二层，楼梯在展厅两侧。",
    "variants": [
      "楼层分布",
      "二层怎么走",
      "怎么上二楼",
      "展厅在哪层",
      "导览图",
      "第一展厅在哪",
      "怎么上楼",
      "二层怎么上去",
      "上二楼怎么走",
      "坐电梯上二楼"
    ],
    "category": "参观导览",
    "intent": "guide",
    "refs": [
      "museum.zones"
    ],
    "sort_order": 54,
    "enabled": true
  },
  {
    "faq_key": "faq-map",
    "question": "导览图在哪里看",
    "answer": "您可以在旁边的大屏上查看实时导览地图，我会同步为您高亮对应展区；也可以扫描服务台的二维码，把地图带到手机上。",
    "variants": [
      "地图在哪",
      "导览图",
      "怎么看地图",
      "屏幕地图"
    ],
    "category": "参观导览",
    "intent": "guide",
    "refs": [
      "svc-info"
    ],
    "sort_order": 55,
    "enabled": true
  },
  {
    "faq_key": "faq-support-howto",
    "question": "我该怎么使用你",
    "answer": "三种方式都可以：直接对着我说普通话，我会自动识别；点屏幕下方的常见问题快捷按钮；或者用键盘打字提问。我说话时您随时可以打断我，我会立刻停下来听您。",
    "variants": [
      "怎么用",
      "怎么跟你说话",
      "你会说话吗",
      "怎么提问",
      "使用说明",
      "你怎么操作"
    ],
    "category": "设备帮助",
    "intent": "support",
    "refs": [
      "device.howto"
    ],
    "sort_order": 70,
    "enabled": true
  },
  {
    "faq_key": "faq-support-voice",
    "question": "声音太小听不清",
    "answer": "音量可以在屏幕右下角调节，点加号就能调大。如果仍然听不清，请告诉我，我为您呼叫现场工作人员检查设备。",
    "variants": [
      "声音太小",
      "听不清",
      "音量怎么调",
      "没有声音",
      "声音有问题"
    ],
    "category": "设备帮助",
    "intent": "support",
    "refs": [
      "device.audio"
    ],
    "sort_order": 71,
    "enabled": true
  },
  {
    "faq_key": "faq-support-mic",
    "question": "我说的话你听不到",
    "answer": "可能是麦克风没有拿到权限，或现场比较嘈杂。您可以先改用键盘打字或点击快捷问题；如果仍然不行，我马上为您转接现场工作人员。",
    "variants": [
      "听不到我说话",
      "麦克风不灵",
      "识别不了",
      "你没反应",
      "语音识别失败"
    ],
    "category": "设备帮助",
    "intent": "support",
    "refs": [
      "device.mic"
    ],
    "sort_order": 72,
    "enabled": true
  },
  {
    "faq_key": "faq-support-screen",
    "question": "屏幕没有反应",
    "answer": "这种情况通常是触摸屏短暂无响应。请稍等十秒，或者按一下屏幕下方的重置按钮。如果还是不行，我立刻为您呼叫现场工作人员。",
    "variants": [
      "屏幕没反应",
      "死机了",
      "卡住了",
      "触摸不灵",
      "黑屏"
    ],
    "category": "设备帮助",
    "intent": "support",
    "refs": [
      "device.screen"
    ],
    "sort_order": 73,
    "enabled": true
  },
  {
    "faq_key": "faq-human",
    "question": "我想找工作人员",
    "answer": "好的，我马上为您呼叫现场工作人员。服务台在序厅东侧，工作人员通常 2 分钟内到达。您也可以直接把问题留在这里，我会转达。",
    "variants": [
      "找工作人员",
      "要人工",
      "转人工",
      "叫个人来",
      "找真人",
      "服务台在哪",
      "我要投诉"
    ],
    "category": "设备帮助",
    "intent": "support",
    "refs": [
      "svc-info"
    ],
    "sort_order": 74,
    "enabled": true
  }
]
