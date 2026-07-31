import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("OhhhMyChat render failed", error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas p-6 text-ink">
        <section className="max-w-md rounded-3xl border border-line bg-surface p-7 text-center shadow-panel">
          <h1 className="text-lg font-semibold">页面显示出现异常</h1>
          <p className="mt-2 text-sm leading-6 text-muted">
            消息数据仍保存在服务器中。请重新载入页面恢复界面。
          </p>
          <button
            className="mt-5 h-11 rounded-xl bg-accent px-5 text-sm font-medium text-white"
            onClick={() => window.location.reload()}
          >
            重新载入
          </button>
        </section>
      </main>
    );
  }
}
