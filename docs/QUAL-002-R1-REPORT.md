# QUAL-002-R1锛氳€冭瘯鍩虹璁炬柦淇涓庡彈鎺ч噸鑰冩姤鍛?
- 鍩虹嚎锛歚956b780`
- 鍒嗘敮锛歚feature/q003-r3-review-evidence`
- 鏃ユ湡锛?026-11-29
- 缁撹锛?*22/27 COMPLETED锛?/27 BLOCKED锛涗笉瀹ｅ竷鍏ㄥ憳閫氳繃**
- 鍘熷 27 浠借褰曚繚鐣欙紝閲嶈€冧娇鐢ㄦ柊 taskId/examId锛屼笉瑕嗙洊鏃ф垚缁?
## 涓€銆佹墽琛岀幆澧冧慨澶?
鏂板/淇敼锛?
```text
scripts/qual-002-r1-rerun.js
src/core/ai-exam.ts
dashboard/exam-center.html
src/core/exam-center-view.ts
src/server.ts
tests/exam-center-view.test.ts
scripts/exam-center-smoke.js
```

淇锛?
| 闂 | 淇 |
|---|---|
| GPT `max_tokens` 涓嶅吋瀹?| OpenAI 璇锋眰鏀圭敤 `max_completion_tokens` |
| GPT-6 temperature 鍙帴鍙?1 | GPT-6 浣跨敤 temperature=1 |
| Kimi 鍙帴鍙?temperature=1 | Kimi 璇锋眰鍥哄畾 temperature=1 |
| Codex CLI JSONL | 澧炲姞 JSONL 浜嬩欢瑙ｆ瀽锛屾彁鍙?agent message |
| WorkBuddy 鍋ュ悍妫€鏌?| 甯?Bearer 鐨?`/models` 鍋ュ悍妫€鏌ワ紱鍖哄垎鐜涓嶅彲鐢?|
| Qwen 429 | 涓€娆″彈鎺ч€€閬块噸璇曪紙8s锛夛紝涓嶆棤闄愰噸璇?|
| DeepSeek 杈撳嚭鎴柇 | max_tokens 鎻愰珮鍒?4096 |
| GPT-4o 缃戠粶澶辫触 | 閲嶆柊璇锋眰骞惰褰曠綉缁滈敊璇紱鏈疆鎴愬姛鎭㈠ |
| 娴嬭瘯 API 璇敤 | 閲嶈€?Prompt 鏄庣‘ CommonJS + `assert.equal` |

娌℃湁浼€犲搷搴旓紱澶辫触淇濈暀鍘熷閿欒銆?
## 浜屻€佸師濮嬫垚缁╀笌閲嶈€冨鐓?
鍘熷 QUAL-002锛?
```text
COMPLETED锛?
FAILED锛?
BLOCKED锛?0
```

R1 鍙楁帶閲嶈€?22 涓潪瀹屾垚鍗曞厓锛?
```text
14 涓浆涓?COMPLETED
8 涓娆￠噸鑰冧粛 BLOCKED
```

閽堝浠嶅彲淇鐨?7 涓崟鍏冨仛绗簩娆″彈鎺ч噸鑰冿細

```text
3 涓浆涓?COMPLETED
4 涓粛 BLOCKED
```

鏈€缁?27 涓墽琛屽崟鍏冩渶鏂扮姸鎬侊細

```text
COMPLETED锛?2
BLOCKED锛?
FAILED锛?锛堝師 2 涓?FAILED 宸查€氳繃淇鍚庣殑鑰冭瘯锛?```

### 2 涓?FAILED 澶嶆牳

| 鎴愬憳 | 鍘熷澶辫触鐐?| 缁撹 | 閲嶈€?|
|---|---|---|---|
| OpenAI gpt-4o-mini | 娴嬭瘯浣跨敤 `t.equal`锛屼絾鍙鍏ヤ簡 `test` | 鑰冭瘯浠诲姟/娴嬭瘯妗嗘灦濂戠害闂锛屼笉鏄ā鍨嬭兘鍔涗笉瓒?| 92.4 COMPLETED |
| Qwen qwen-long | 浠?`node:test` 瀵煎叆 `expect`锛屾祴璇?API 閿欒 | 鑰冭瘯浠诲姟/娴嬭瘯妗嗘灦濂戠害闂 | 92.4 COMPLETED |

閲嶈€冧娇鐢ㄦ柊 taskId锛屽師濮?FAILED 璁板綍鏈鐩栥€?
## 涓夈€佹渶缁?5 涓?BLOCKED

| 鎵ц鍗曞厓 | 妯″瀷 | 鍘熷洜 |
|---|---|---|
| Qwen | qwen-turbo | HTTP 429锛岄€€閬垮悗浠嶉檺娴?|
| Codex CLI | codex-cli | CLI 鏄庣‘涓嶆敮鎸佽妯″瀷锛圕hatGPT 璐﹀彿锛?|
| WorkBuddy | auto | 杩斿洖 JSON 鎴柇/鏍煎紡閿欒 |
| WorkBuddy | glm-5.1 | WorkBuddy CLI 杩斿洖 502/鏃犳枃鏈?|
| Kimi | kimi-k3 | 杈撳嚭 JSON 鎴柇 |

杩欎簺涓嶆槸 0 鍒嗭紝涔熶笉璁″叆鑳藉姏澶辫触锛涚姸鎬佷负 BLOCKED锛岀瓑寰呯幆澧?鍗忚淇鍚庨噸鑰冦€?
## 鍥涖€丳rovider 閫傞厤缁撴灉

- OpenAI GPT-6 / 4o / 4.1锛氶噸鑰冩垚鍔燂紱
- gpt-4o-mini锛氭祴璇曞绾︿慨姝ｅ悗鎴愬姛锛?- DeepSeek flash/reasoner/chat锛氬叏閮ㄥ畬鎴愶紱
- Qwen max/plus/long锛氬畬鎴愶紱turbo 浠?429锛?- Codex CLI 10 涓ā鍨嬶細瀹屾垚锛沗codex-cli` 涓嶆敮鎸侊紱
- 璞嗗寘锛氬畬鎴愶紱
- WorkBuddy wb-2锛氬畬鎴愶紱wb-0/wb-1 浠嶅崗璁け璐ワ紱
- Kimi锛氫粛 JSON 鎴柇銆?
## 浜斻€佽€冭瘯涓績 UI

鏂板锛?
```text
dashboard/exam-center.html
/api/exams
```

灞曠ず锛?
- 27 涓墽琛屽崟鍏冿紱
- Provider/妯″瀷/鎵ц鏂瑰紡锛?- 鏈€鏂扮姸鎬侊紱
- 鎬诲垎锛?- 鏈€寮?鏈€寮辫兘鍔涳紱
- 鍘嗗彶鑰冭瘯娆℃暟锛?- BOSS 鍐崇瓥鍥哄畾涓?`PENDING`锛?- 鏉冮檺鍥哄畾涓?`UNASSIGNED`銆?
Electron 瀹為檯鍐掔儫锛?
```json
{
  "ok": true,
  "title": "AI 鑳藉姏鑰冭瘯涓績 路 Multi-AI Studio",
  "bodyLength": 4442,
  "cards": 5,
  "rows": 27,
  "errors": []
}
```

娌℃湁鑷姩浠诲懡宀椾綅锛屾病鏈夎嚜鍔ㄤ慨鏀规潈闄愩€?
## 鍏€佹垚缁╀笌璐圭敤

鍘熷 + R1 + R1b锛?
```text
鍘熷锛?8 娆?HTTP 鎴愬姛璋冪敤锛?,176 / 11,546 Token锛?0.002926986
R1锛?6 娆¤皟鐢紝2,400 / 9,968 Token锛?0.00186135
R1b锛? 娆¤皟鐢紝62,269 / 14,786 Token锛?0.015431318
鍚堣锛氱害 67,845 / 36,300 Token锛岀害 $0.020219654
```

Codex CLI 娌℃湁 token usage锛屼笉浼€?Token銆?鎵€鏈夊け璐ヤ繚鐣欓敊璇紱鏃犳棤闄愰噸璇曘€?
## 涓冦€佷笓椤规祴璇曚笌璐ㄩ噺

宸插瓨鍦?鏂板鐨勬祴璇曪細

- Evidence 浼€犮€侀敊璇鍙枫€佽繃鏈?HEAD銆佽法浠撳簱锛?- L3/L4/L5 璇佹嵁闂ㄧ锛?- 绌烘牸寮?瓒呮椂/鍐茬獊/閿欒鎵瑰噯锛?- 娴嬭瘯璇佹嵁鍥涘垎绫伙紱
- 鑰冭瘯涓績瑙嗗浘娴嬭瘯锛?- Electron 鑰冭瘯涓績鍐掔儫銆?
浠嶆湭瀹屾垚锛?
- 绌烘祴璇?鍋囬€氳繃鐨勭湡瀹炶嚜鍔ㄦ娴嬶紱
- Evidence 浼€犵殑鐙珛鑰冭瘯涓撻」锛?- 姝ｇ‘瀹炵幇璇嫆缁濈殑鐪熷疄妯″瀷涓撻」锛?- 闀夸换鍔′腑鏂仮澶嶇湡瀹炴墽琛岋紱
- 澶?AI 浠诲姟浜ゆ帴鐪熷疄鎵ц锛?- 闅愯棌 BUG 鐨勭嫭绔嬭涓?oracle锛?- 宀椾綅闃堝€兼牎鍑嗕笌 BOSS 鍏佽/闄愬埗/绂佹鎺у埗銆?
## 鍏€佸洖褰掍笌鏋勫缓

绗竴娆″叏閲忓洖褰掞細

```text
403 / 6 fail锛圲I-05 鏃跺簭/绔彛锛?```

闅旂 UI-05锛?
```text
7/7 閫氳繃
```

绗簩娆″叏閲忥細

```text
408 / 1 fail锛圝obKeeper 鏃跺簭锛?```

闅旂 JobKeeper锛?
```text
3/3 閫氳繃
```

鏈€缁堝叏閲忥細

```text
410/410 閫氳繃
```

鏋勫缓锛氶€氳繃銆?Electron锛氳€冭瘯涓績鍐掔儫閫氳繃銆?
鍥炲綊 flake 鍘熷鏃ュ織淇濈暀锛屼笉闅愯棌銆?
## 涔濄€佺粨璁?
```text
27 涓墽琛屽崟鍏冿細鍏ㄩ儴鏈夋槑纭渶鏂扮姸鎬?COMPLETED锛?2
BLOCKED锛?
FAILED锛?
```

娌℃湁鑷姩浠诲懡宀椾綅锛涙墍鏈?BOSS 鍐崇瓥淇濇寔 PENDING銆?
鍓╀綑 5 涓?BLOCKED 闇€瑕佺幆澧?鍗忚淇鍚庡啀娆″彈鎺ч噸鑰冿紱涓嶈兘鎶婂畠浠綋浣滄ā鍨嬭兘鍔?0 鍒嗭紝涔熶笉鑳藉洜涓?22 涓畬鎴愬氨瀹ｅ竷鍏ㄤ綋閫氳繃銆?
璇佹嵁锛?
```text
docs/evidence/qual-002-exams.json
docs/evidence/qual-002-r1-retries.json
docs/evidence/qual-002-r1b-retries.json
docs/evidence/qual-002-exam-archive.json
docs/evidence/qual-002-r1-rerun.log
docs/evidence/qual-002-r1b-rerun.log
docs/evidence/qual-002-exam-center-smoke.json
```

Git 鎻愪氦瑙佹渶缁堣褰曪紱宸ヤ綔鍖烘彁浜ゅ悗 clean銆?
