// CatPop v1.4 · 修改本文件后重新加载扩展并刷新网页。
globalThis.CATPOP = Object.freeze({
  THRESHOLD: 600, // 正式使用 600 秒；测试可临时改为 5
  SNOOZE: 600,
  LOCAL_MAX: 30,
  TIMING_WHITELIST: Object.freeze([
    'scholar.google.com', 'scholar.google.co.uk', 'scholar.google.com.hk',
    'scholar.google.com.tw', 'scholar.google.de', 'scholar.google.ca',
    'scholar.google.com.au', 'docs.google.com', 'overleaf.com',
    'webofscience.com', 'webofknowledge.com', 'cnki.net',
    'sci-hub.se', 'sci-hub.st', 'sci-hub.ru', 'zotero.org', 'readcube.com'
  ]),
  LINES: [
    "修复工匠发来现场照片", "阿尔乔姆检查了你的屏幕时长",
    "onca：酸奶油不酸，别吃了", "积分已跑600秒，请查看结果",
    "大虫睡了，你也睡", "数值已收敛，猫觉得可以了",
    "检测到末日饲料摄入过量", "猫不需要你知道PCA"
  ]
});
