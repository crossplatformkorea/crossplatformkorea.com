// Fills the local server with posts, comments, requests, an app and chats.
import { ConvexHttpClient } from 'convex/browser'; import { anyApi as api } from 'convex/server'; import { execFileSync } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const run = (f, a) => execFileSync('bunx', ['convex', 'run', f, JSON.stringify(a ?? {})], { env: { ...process.env, CONVEX_AGENT_MODE: 'anonymous' } }).toString();
const member = async () => { const c = new ConvexHttpClient('http://127.0.0.1:3210'); const tokens = await c.mutation(api.localtest.enter, {}); c.setAuth(tokens.accessToken); return { c, userId: tokens.userId }; };
const a = await member(), b = await member();
for (const m of [a, b]) await m.c.mutation(api.users.mutation.ensureUserProfile, {});
await a.c.mutation(api.users.mutation.updateProfile, { displayName: 'tester-a', description: 'React Native 개발자입니다. 크로스플랫폼을 좋아합니다.', socialLinks: ['https://github.com/crossplatformkorea'], tags: ['react-native', 'expo'], lookingFor: '함께할 동료', expectations: '지식 공유' });
await b.c.mutation(api.users.mutation.updateProfile, { displayName: 'tester-b', tags: ['flutter'] });
const md = '# 제목 하나\n\n본문 **굵게** _기울임_ ~~취소~~ `code` [링크](https://example.com) @tester-b\n\n## 제목 둘\n\n- 하나\n- 둘\n  - 셋\n\n1. 첫째\n2. 둘째\n\n- [x] 완료\n- [ ] 할 일\n\n> 인용문입니다.\n\n```tsx\nconst App = () => <Text>안녕</Text>;\n```\n\n| 이름 | 값 |\n| --- | --- |\n| 가 | 1 |\n| 나 | 2 |\n\n---\n\n### 제목 셋\n\n끝.';
let post; for (const [i, category] of ['NEWS', 'QA', 'FREE_BOARD', 'JOB_POSTING'].entries()) post = await a.c.mutation(api.posts.mutation.createPost, { category, title: `테스트 글 ${i + 1} Cross-platform post`, content: md, tags: ['expo', 'flutter', '한국어'] });
await a.c.mutation(api.posts.mutation.createPost, { category: 'INFO_SHARE', title: '임시 저장 글', content: '초안', tags: [], status: 'draft' });
await b.c.mutation(api.comments.mutation.addComment, { postId: post, content: '좋은 글이네요 @tester-a **감사합니다**' });
await a.c.mutation(api.comments.mutation.addComment, { postId: post, content: '고맙습니다.\n둘째 줄' });
await b.c.mutation(api.posts.mutation.toggleLike, { postId: post }).catch((e) => console.log('like', e.message));
const { id: fr } = await a.c.mutation(api.featureRequests.mutation.add, { title: '다크 모드 개선', description: '설명입니다. **굵게**' });
await b.c.mutation(api.featureRequests.mutation.addComment, { featureRequestId: fr, content: '찬성합니다' }).catch((e) => console.log('fr', e.message));
await b.c.mutation(api.featureRequests.mutation.add, { title: '다른 회원의 요청', description: '설명' });
await a.c.mutation(api.showcases.mutation.createShowcase, { title: '우리 앱', description: '소개 글입니다', category: 'REACT_NATIVE', imageUrl: 'http://localhost/x.png', websiteUrl: 'https://example.com', tags: ['expo'] }).catch((e) => console.log('show', e.message.slice(0, 400)));
await a.c.mutation(api.chats.mutation.storeApiKey, { apiKey: 'sk-local-test' });
for (const t of ['두 번째 대화', '첫 대화']) { const id = await a.c.mutation(api.chats.mutation.createConversation, { title: t }); run('localtest:say', { conversationId: id, role: 'user', content: '안녕하세요' }); run('localtest:say', { conversationId: id, role: 'assistant', content: md }); }
writeFileSync('state.json', JSON.stringify({ post, fr, userId: a.userId }));
console.log('ok', post, fr);
