/**
 * What the assistant says when it has no answer. These are saved as the chat
 * message, so the browser cannot translate them later.
 */
const REPLIES = {
  en: {
    greeting: 'Hello! How can I help you?',
    missingKey: 'No OpenAI API key is saved. Please add yours.',
    unreadableKey: 'Your OpenAI API key could not be read. Please enter it again.',
    interrupted: 'The answer was interrupted. Please send your message again.',
    empty: 'Sorry, no answer could be generated.',
    openaiError: 'OpenAI returned an error.',
    failed: 'Sorry, something went wrong while answering.',
  },
  ko: {
    greeting: '안녕하세요! 무엇을 도와드릴까요?',
    missingKey: '저장된 OpenAI API 키가 없습니다. 키를 등록해 주세요.',
    unreadableKey: 'OpenAI API 키를 읽을 수 없습니다. 키를 다시 입력해 주세요.',
    interrupted: '답변이 중단되었습니다. 메시지를 다시 보내 주세요.',
    empty: '죄송합니다. 응답을 생성할 수 없었습니다.',
    openaiError: 'OpenAI API 호출 중 오류가 발생했습니다.',
    failed: '죄송합니다. 응답 중 오류가 발생했습니다.',
  },
  ja: {
    greeting: 'こんにちは！何かお手伝いできますか？',
    missingKey: 'OpenAI APIキーが保存されていません。キーを登録してください。',
    unreadableKey: 'OpenAI APIキーを読み取れませんでした。もう一度入力してください。',
    interrupted: '回答が中断されました。もう一度メッセージを送信してください。',
    empty: '申し訳ありません。回答を生成できませんでした。',
    openaiError: 'OpenAI APIの呼び出し中にエラーが発生しました。',
    failed: '申し訳ありません。回答中にエラーが発生しました。',
  },
};

export const chatReplies = (locale: 'ko' | 'en' | 'ja') => REPLIES[locale];
