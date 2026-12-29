import { Component } from "react";
import { posText as t } from "./startTexts.js";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { NotReachedLine } from "./TimedLoading.jsx";

// A screen that throws while rendering shows this instead of a blank page. "Try again" renders the
// screen once more; if it fails again it is not offered a second time (it would only reload into the
// same crash). "Go back" returns to the previous screen the way its own Back does, so the draft is kept.
// A screen whose file did not arrive (lazyScreens.jsx) shows the amber "Could not reach the server." line instead, and
// may be tried as often as needed: nothing is broken, and each try asks for the file again.
export default class PosErrorBoundary extends Component {
  state = { error: null, retried: false };

  static getDerivedStateFromError(error) {
    return { error };
  }

  // The detail goes to the console for developers; the merchant sees only the plain message.
  componentDidCatch(error, info) {
    console.error("A POS screen failed to render.", error, info?.componentStack);
    // A file that did not arrive (lazyScreens.jsx): the failure is shown now, so the next try may ask for it again.
    error?.askAgain?.();
  }

  // Frame: what the message is drawn in (LateOverlay.jsx covers the screen with it); a page has none.
  render() {
    if (!this.state.error) return this.props.children;
    const { Frame } = this.props;
    return Frame ? <Frame>{this.message()}</Frame> : this.message();
  }

  message() {
    if (this.state.error.screenNotLoaded === true) {
      return (
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 py-6" role="alert">
          <NotReachedLine />
          <div className="flex w-full flex-col gap-3 md:max-w-60">
            <PosPrimaryButton type="button" onClick={() => this.setState({ error: null })}>{t("money.retry")}</PosPrimaryButton>
            {this.props.onBack && <PosSecondaryButton type="button" onClick={() => this.props.onBack()}>{t("money.goBack")}</PosSecondaryButton>}
          </div>
        </main>
      );
    }
    const buttonClass = "min-h-12 rounded-xl border-2 border-status-red-900 bg-white px-4 text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-status-red-900";
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-6" role="alert">
        <section className="rounded-2xl border-2 border-status-red-900 bg-status-red-100 p-4 text-status-red-950">
          <CardTitle as="h1" tone="text-status-red-950">{t("money.screenError")}</CardTitle>
          <div className="mt-4 flex flex-wrap gap-2">
            {this.props.onBack && (
              <button type="button" onClick={() => this.props.onBack()} className={buttonClass}>
                {t("money.goBack")}
              </button>
            )}
            {!this.state.retried && (
              <button type="button" onClick={() => this.setState({ error: null, retried: true })} className={buttonClass}>
                {t("money.retry")}
              </button>
            )}
          </div>
        </section>
      </main>
    );
  }
}
