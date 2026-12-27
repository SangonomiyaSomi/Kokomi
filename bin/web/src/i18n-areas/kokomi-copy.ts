// 第三轮前端（bin/web）新增或改写的界面文案。共享字典在 bin/src/i18n/areas（各端共用，不在 web 的写入范围内）；
// 这里用共享 i18n 的 addArea 在 web 运行时注册这些键，随页面语言切换。zh-CN 是 t() 的源字符串本身。
// 单角色：设置分类「心海」、固定名字「珊瑚宫心海」、联系作者（Bilibili / GitHub）与去除人设/多角色说法后的提示。
import type { AreaDict } from '../../../src/i18n/index.ts'

const area = {
  en: {
    // ---------- 设置 · 心海（单角色） ----------
    '珊瑚宫心海': 'Sangonomiya Kokomi',
    '按钮、菜单和提示用的语言。心海平时说什么话，可以在「心海」里选。': 'The language for buttons, menus and hints. To choose what Kokomi herself speaks, open “Kokomi”.',
    '超出这个水平的东西她是真的不懂。换一个档位，她从下一句话开始按新的水平来懂事情。': 'Things beyond this level really are unknown to her. Change the level and she will answer with the new level of understanding from her next sentence on.',
    '{name}现在用她自己的模型（{model}），在上面「心海」里改。这里改的是默认共用的模型。': '{name} is using her own model ({model}), which you can change above under “Kokomi”. This section changes the shared default model.',
    '角色说明': 'Character notes',
    '她每次回话，都要把她的角色说明、记忆和最近的聊天一起读一遍。这里决定一次最多读多少。': 'Every time she replies, she reads her character notes, her memories and the recent chat together. This decides how much she can read at once.',

    // ---------- 联系作者：作者自己的 Bilibili 与 GitHub ----------
    'Bilibili 主页': 'On Bilibili',
    '来 B 站找我，视频和日常都在这里': 'Find me on Bilibili for videos and little everyday moments',
    '我写的代码和开源项目都在这里': 'My code and open-source projects live here',
    '这里是 Kokomi，心海陪在你身边。遇到问题、想提建议，或者只是想聊聊使用感受，欢迎来 Bilibili 或 GitHub 找我。': 'This is Kokomi — she stays by your side. If something goes wrong, you have an idea, or simply want to share what it feels like to use her, come find me on Bilibili or GitHub.',
    '作者的 Bilibili 和 GitHub': 'The author on Bilibili and GitHub',
  },
  'zh-TW': {
    // ---------- 設定 · 心海（單角色） ----------
    '珊瑚宫心海': '珊瑚宮心海',
    '按钮、菜单和提示用的语言。心海平时说什么话，可以在「心海」里选。': '按鈕、選單和提示用的語言。心海平時說什麼話，可以在「心海」裡選。',
    '超出这个水平的东西她是真的不懂。换一个档位，她从下一句话开始按新的水平来懂事情。': '超出這個水平的東西她是真的不懂。換一個檔位，她從下一句話開始按新的水平來懂事情。',
    '{name}现在用她自己的模型（{model}），在上面「心海」里改。这里改的是默认共用的模型。': '{name}現在用她自己的模型（{model}），在上面「心海」裡改。這裡改的是預設共用的模型。',
    '角色说明': '角色說明',
    '她每次回话，都要把她的角色说明、记忆和最近的聊天一起读一遍。这里决定一次最多读多少。': '她每次回話，都要把她的角色說明、記憶和最近的聊天一起讀一遍。這裡決定一次最多讀多少。',

    // ---------- 聯絡作者：作者自己的 Bilibili 與 GitHub ----------
    'Bilibili 主页': 'Bilibili 個人頁面',
    '来 B 站找我，视频和日常都在这里': '來 B 站找我，影片和日常都在這裡',
    '我写的代码和开源项目都在这里': '我寫的程式碼和開源專案都在這裡',
    '这里是 Kokomi，心海陪在你身边。遇到问题、想提建议，或者只是想聊聊使用感受，欢迎来 Bilibili 或 GitHub 找我。': '這裡是 Kokomi，心海陪在你身邊。遇到問題、想提建議，或者只是想聊聊使用感受，歡迎來 Bilibili 或 GitHub 找我。',
    '作者的 Bilibili 和 GitHub': '作者的 Bilibili 和 GitHub',
  },
  ja: {
    // ---------- 設定 · 心海（単一キャラクター） ----------
    '珊瑚宫心海': '珊瑚宮心海',
    '按钮、菜单和提示用的语言。心海平时说什么话，可以在「心海」里选。': 'ボタンやメニュー、ヒントに使う言語です。心海が普段どんな言葉で話すかは「心海」で選べます。',
    '超出这个水平的东西她是真的不懂。换一个档位，她从下一句话开始按新的水平来懂事情。': 'このレベルを超えたことは本当に知りません。段階を変えると、次のひとことから新しいレベルで理解して話します。',
    '{name}现在用她自己的模型（{model}），在上面「心海」里改。这里改的是默认共用的模型。': '{name} は今、彼女専用のモデル（{model}）を使っています。変更は上の「心海」から。ここでは既定の共有モデルを変えます。',
    '角色说明': 'キャラクター設定',
    '她每次回话，都要把她的角色说明、记忆和最近的聊天一起读一遍。这里决定一次最多读多少。': '彼女は返事のたびに、キャラクター設定・記憶・最近の会話をまとめて読み返します。ここでは一度に読める量を決めます。',

    // ---------- 作者に連絡：作者自身の Bilibili と GitHub ----------
    'Bilibili 主页': 'Bilibili プロフィール',
    '来 B 站找我，视频和日常都在这里': 'Bilibili で動画や日々のあれこれを投稿しています',
    '我写的代码和开源项目都在这里': '書いたコードやオープンソースのプロジェクトはこちら',
    '这里是 Kokomi，心海陪在你身边。遇到问题、想提建议，或者只是想聊聊使用感受，欢迎来 Bilibili 或 GitHub 找我。': 'ここは Kokomi。心海はいつもあなたのそばにいます。困ったことや「こんな機能がほしい」という声、ただ使用感を話したいだけでも、Bilibili か GitHub でぜひ声をかけてください。',
    '作者的 Bilibili 和 GitHub': '作者の Bilibili と GitHub',
  },
} satisfies AreaDict

export default area
