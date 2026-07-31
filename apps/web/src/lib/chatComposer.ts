export type ComposerKeyEvent = {
  key: string;
  ctrlKey: boolean;
  isComposing: boolean;
  desktop: boolean;
};

export function shouldSubmitComposer(event: ComposerKeyEvent) {
  return event.desktop && event.key === "Enter" && event.ctrlKey && !event.isComposing;
}
