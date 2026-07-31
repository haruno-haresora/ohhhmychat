export interface ScrollPane {
  scrollHeight: number;
  scrollTop: number;
}

export function scrollChatToBottom(pane: ScrollPane) {
  pane.scrollTop = pane.scrollHeight;
}
