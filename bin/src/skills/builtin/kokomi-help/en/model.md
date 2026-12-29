---
keywords: model, provider, api, key, api key, deepseek, switch model, change model, thinking, think, reasoning, api address, base url, custom, openai, kimi, qwen, ollama
---
# Model and key
In "{{ui:设置}} → {{ui:模型}}":
1. "{{ui:用哪家的模型}}": DeepSeek by default, others are there too, or "custom" with your own API address (anything OpenAI-compatible).
2. "{{ui:把 key 贴到这里}}": they get the key from that provider's website, there's a link next to it. Things running on their own computer (like Ollama) need no key.
3. "{{ui:模型}}": pick one or type a model name. Some models "{{ui:能看图}}", some "{{ui:看不了图}}".
4. "{{ui:回复前想多久}}": "{{ui:不想}}" is fastest and cheapest; "{{ui:想一下}}" makes fewer mistakes; "{{ui:认真想}}" is more careful; "{{ui:想很久}}" is slowest and most expensive.
5. Click "{{ui:试一下能不能用}}", save once it connects.

Switching provider keeps the other provider's key, so switching back needs no retyping. "{{ui:删掉这个 key}}" removes it.
If they need multiple endpoints or custom HTTP headers, they can manage multiple provider profiles under "{{ui:模型}}", pick an active profile for chat and a background profile, set a separate background model for utility tasks (like memory extraction), and add custom request headers as needed.
You can switch to another model of the same provider and change how long you think (change_setting); keys, the API address and switching provider they do themselves. Never ask for a key in the chat, and tell them not to paste it there.
