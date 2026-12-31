import React from "react";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import "@/i18n";
import InstallPrompt, { INSTALL_PROMPT_CHECK_MS } from "./InstallPrompt";

// Mock the appSettings module
const mockSetInstallPromptDismissed = jest.fn();
const mockGetInstallPromptDismissedTime = jest.fn();

jest.mock("@/utils/appSettings", () => ({
  setInstallPromptDismissed: () => mockSetInstallPromptDismissed(),
  getInstallPromptDismissedTime: () => mockGetInstallPromptDismissedTime(),
}));

// Signed-in state for the iPhone steps' last line (null = outside AuthProvider).
let mockAuth: { isAuthenticated: boolean } | null = null;
jest.mock("@/contexts/AuthProvider", () => ({
  useOptionalAuth: () => mockAuth,
}));

interface TestInstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  preventDefault: () => void;
}

function dispatchInstallEvent(promptMock: jest.Mock) {
  const event = new Event("beforeinstallprompt") as TestInstallEvent;
  event.preventDefault = jest.fn();
  event.prompt = promptMock;
  event.userChoice = Promise.resolve({ outcome: "accepted" });
  window.dispatchEvent(event);
}

// The prompt shows at the next calm moment, not at once (INSTALL_PROMPT_CHECK_MS).
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** Past the moment the prompt would have shown: only then does "not there" mean anything. */
async function pastCalmCheck() {
  await act(async () => {}); // The mount's own check first: it starts the timer.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(INSTALL_PROMPT_CHECK_MS + 1);
  });
}

describe("InstallPrompt", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetInstallPromptDismissedTime.mockResolvedValue(null);
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: jest.fn().mockReturnValue({
        matches: false,
        addListener: jest.fn(),
        removeListener: jest.fn(),
      }),
    });
  });

  it("shows and handles install prompt", async () => {
    const promptMock = jest.fn().mockResolvedValue(undefined);
    await act(async () => {
      render(<InstallPrompt />);
    });

    act(() => {
      dispatchInstallEvent(promptMock);
    });

    const installBtn = await screen.findByText("Install");
    await act(async () => {
      fireEvent.click(installBtn);
    });

    expect(promptMock).toHaveBeenCalled();
  });

  it("dismisses the prompt", async () => {
    await act(async () => {
      render(<InstallPrompt />);
    });

    // Dispatch install event
    await act(async () => {
      dispatchInstallEvent(jest.fn());
    });

    // Wait for the install prompt to appear
    const dismissBtn = await screen.findByText("Not now");

    await act(async () => {
      fireEvent.click(dismissBtn);
    });

    // Wait for async storage operation to complete
    await waitFor(() => {
      expect(mockSetInstallPromptDismissed).toHaveBeenCalled();
    });
  });
});

/**
 * iPhone / iPad Safari: no beforeinstallprompt, so the Add to Home Screen
 * bottom sheet (C20) shows on its own, once per tab session.
 * @integration
 */
describe("InstallPrompt on iPhone Safari", () => {
  const UA_IOS26 =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
  const UA_IOS_CHROME =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
  const UA_ANDROID =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  const originalNavigator = global.navigator;

  function setDevice(userAgent: string, standalone = false) {
    Object.defineProperty(global, "navigator", {
      value: { ...originalNavigator, userAgent, maxTouchPoints: 5 },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: jest.fn().mockImplementation((query: string) => ({
        matches: standalone && query === "(display-mode: standalone)",
        media: query,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      })),
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    mockGetInstallPromptDismissedTime.mockResolvedValue(null);
    mockSetInstallPromptDismissed.mockResolvedValue(undefined);
    mockAuth = null;
  });

  afterEach(() => {
    Object.defineProperty(global, "navigator", { value: originalNavigator, configurable: true, writable: true });
    mockAuth = null;
  });

  /** @critical signed out (sign-in screen): the bottom sheet shows by itself, add first, sign in only then */
  it("shows the signed-out bottom sheet by itself, with no Not now", async () => {
    setDevice(UA_IOS26);
    mockAuth = { isAuthenticated: false };
    await act(async () => {
      render(<InstallPrompt />);
    });

    expect(await screen.findByTestId("ios-install-guide")).toBeInTheDocument();
    expect(screen.getByText("Add MatchOps to your Home Screen first, then sign in")).toBeInTheDocument();
    expect(screen.getByText("Open MatchOps from its Home Screen icon and sign in or create an account.")).toBeInTheDocument();
    expect(screen.getByTestId("ios-install-safari-note")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue in Safari" })).toBeInTheDocument();
    // Only this Safari's menu (iOS 26), not the older one.
    expect(screen.queryByText(/in the bottom bar/)).not.toBeInTheDocument();
    expect(screen.queryByText("Not now")).not.toBeInTheDocument();
    expect(screen.queryByText("Show how")).not.toBeInTheDocument();
  });

  /** @critical signed in: the steps end with "sign in again with the same email", no Safari note */
  it("signed in: the sheet ends with sign in again, and has no Safari note", async () => {
    setDevice(UA_IOS26);
    mockAuth = { isAuthenticated: true };
    await act(async () => {
      render(<InstallPrompt />);
    });

    expect(await screen.findByText(/sign in again with the same email/)).toBeInTheDocument();
    expect(screen.queryByTestId("ios-install-safari-note")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue in Safari" })).toBeInTheDocument();
  });

  /** @critical once per tab session: Continue in Safari keeps it away until the next session */
  it("Continue in Safari hides it for the rest of the session; the next session shows it again", async () => {
    setDevice(UA_IOS26);
    let first!: ReturnType<typeof render>;
    await act(async () => {
      first = render(<InstallPrompt />);
    });
    const continueButton = await screen.findByRole("button", { name: "Continue in Safari" });
    await act(async () => {
      fireEvent.click(continueButton);
    });
    expect(screen.queryByTestId("ios-install-guide")).not.toBeInTheDocument();
    // Not the 24 h rule: nothing is written to the app settings.
    expect(mockSetInstallPromptDismissed).not.toHaveBeenCalled();
    first.unmount();

    // Same session (a reload or another screen): stays away, also on window focus.
    const second = render(<InstallPrompt />);
    await pastCalmCheck();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await pastCalmCheck();
    expect(screen.queryByTestId("ios-install-guide")).not.toBeInTheDocument();
    second.unmount();

    // A new session.
    sessionStorage.clear();
    render(<InstallPrompt />);
    expect(await screen.findByTestId("ios-install-guide")).toBeInTheDocument();
  });

  it("the backdrop counts as Continue in Safari", async () => {
    setDevice(UA_IOS26);
    await act(async () => {
      render(<InstallPrompt />);
    });
    const backdrop = await screen.findByTestId("ios-install-guide-backdrop");
    await act(async () => {
      fireEvent.click(backdrop);
    });
    expect(screen.queryByTestId("ios-install-guide")).not.toBeInTheDocument();
    expect(sessionStorage.getItem("matchops.iosInstallSheetDismissed")).toBe("1");
  });

  /** @critical never in the home-screen app, the Play app (TWA), Android Chrome without the event or other iOS browsers */
  it.each([
    ["the iPhone home-screen app", UA_IOS26, true],
    ["the Play app (TWA, standalone)", UA_ANDROID, true],
    ["Android Chrome before beforeinstallprompt", UA_ANDROID, false],
    ["Chrome on iPhone (it gets the open-in-Safari note instead)", UA_IOS_CHROME, false],
  ])("shows no install steps in %s", async (_label, ua, standalone) => {
    setDevice(ua, standalone);
    await act(async () => {
      render(<InstallPrompt />);
    });
    await pastCalmCheck();
    expect(screen.queryByTestId("ios-install-guide")).not.toBeInTheDocument();
  });

  /** @critical Android keeps calling the browser's own install dialog */
  it("on Android, Install still calls the browser's install dialog, not the iPhone steps", async () => {
    setDevice(UA_ANDROID);
    const promptMock = jest.fn().mockResolvedValue(undefined);
    await act(async () => {
      render(<InstallPrompt />);
    });
    act(() => {
      dispatchInstallEvent(promptMock);
    });
    const install = await screen.findByText("Install");
    await act(async () => {
      fireEvent.click(install);
    });
    expect(promptMock).toHaveBeenCalled();
    expect(screen.queryByTestId("ios-install-guide")).not.toBeInTheDocument();
  });
});

/**
 * iPhone in another browser or an in-app browser: Add to Home Screen works only
 * in Safari, so the overlay asks to open the page there and copies the link.
 * @integration
 */
describe("InstallPrompt: open in Safari", () => {
  const UA_IOS_CHROME =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
  const UA_IOS_INSTAGRAM =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.32.110 (iPhone15,2; iOS 18_6; fi_FI; fi; scale=3.00; 1179x2556; 664211562)";
  const UA_IOS_SAFARI =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
  const UA_ANDROID =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  const MESSAGE =
    "You can add MatchOps to the Home Screen only in Safari. Copy the link and paste it into Safari's address bar.";
  const originalNavigator = global.navigator;
  const originalExecCommand = document.execCommand;

  function setDevice(userAgent: string, opts: { standalone?: boolean; clipboard?: unknown } = {}) {
    Object.defineProperty(global, "navigator", {
      value: { ...originalNavigator, userAgent, maxTouchPoints: 5, clipboard: opts.clipboard },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: jest.fn().mockImplementation((query: string) => ({
        matches: Boolean(opts.standalone) && query === "(display-mode: standalone)",
        media: query,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      })),
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetInstallPromptDismissedTime.mockResolvedValue(null);
    mockSetInstallPromptDismissed.mockResolvedValue(undefined);
    mockAuth = null;
  });

  afterEach(() => {
    Object.defineProperty(global, "navigator", { value: originalNavigator, configurable: true, writable: true });
    document.execCommand = originalExecCommand;
  });

  /** @critical Chrome on iPhone and Instagram's in-app browser get the Safari note, not the steps */
  it.each([
    ["Chrome on iPhone", UA_IOS_CHROME],
    ["Instagram's in-app browser", UA_IOS_INSTAGRAM],
  ])("shows the open-in-Safari note in %s", async (_label, ua) => {
    setDevice(ua);
    await act(async () => {
      render(<InstallPrompt />);
    });
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    expect(screen.getByText("Copy link")).toBeInTheDocument();
    expect(screen.getByText("Not now")).toBeInTheDocument();
    expect(screen.queryByText("Show how")).not.toBeInTheDocument();
  });

  /** @critical Safari gets the Add to Home Screen sheet instead; standalone, Android and desktop get neither */
  it.each([
    ["Safari (the Home Screen sheet instead)", UA_IOS_SAFARI, false],
    ["the home-screen app", UA_IOS_CHROME, true],
    ["Android Chrome", UA_ANDROID, false],
    ["the Play app (TWA)", UA_ANDROID, true],
  ])("does not show it in %s", async (_label, ua, standalone) => {
    setDevice(ua, { standalone });
    await act(async () => {
      render(<InstallPrompt />);
    });
    await pastCalmCheck();
    expect(screen.queryByTestId("open-in-safari")).not.toBeInTheDocument();
    expect(screen.queryByText("Copy link")).not.toBeInTheDocument();
    if (ua === UA_IOS_SAFARI) {
      expect(screen.getByTestId("ios-install-guide")).toBeInTheDocument();
    }
  });

  /** @critical Copy link copies the app address and says Copied */
  it("Copy link copies the address with the Clipboard API and says Copied", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    setDevice(UA_IOS_CHROME, { clipboard: { writeText } });
    await act(async () => {
      render(<InstallPrompt />);
    });
    const copy = await screen.findByText("Copy link");
    await act(async () => {
      fireEvent.click(copy);
    });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/`);
    expect(screen.getByText("Copied")).toBeInTheDocument();
    expect(screen.queryByTestId("open-in-safari-url")).not.toBeInTheDocument();
  });

  /** @edge-case no Clipboard API (or it refuses): the textarea + execCommand fallback */
  it("falls back to execCommand when the Clipboard API is missing or refuses", async () => {
    const execCommand = jest.fn().mockReturnValue(true);
    document.execCommand = execCommand;
    setDevice(UA_IOS_INSTAGRAM, { clipboard: { writeText: jest.fn().mockRejectedValue(new Error("denied")) } });
    await act(async () => {
      render(<InstallPrompt />);
    });
    const copyLink = await screen.findByText("Copy link");
    await act(async () => {
      fireEvent.click(copyLink);
    });
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(screen.getByText("Copied")).toBeInTheDocument();
  });

  /** @edge-case nothing can copy: the address shows on the card to copy by hand */
  it("shows the address to copy by hand when copying fails", async () => {
    document.execCommand = jest.fn().mockReturnValue(false);
    setDevice(UA_IOS_INSTAGRAM, { clipboard: undefined });
    await act(async () => {
      render(<InstallPrompt />);
    });
    const copyLink = await screen.findByText("Copy link");
    await act(async () => {
      fireEvent.click(copyLink);
    });
    const url = screen.getByTestId("open-in-safari-url");
    expect(url).toHaveTextContent("Copying the link did not work. Copy it from here:");
    expect(url).toHaveTextContent(`${window.location.origin}/`);
    expect(screen.queryByText("Copied")).not.toBeInTheDocument();
  });

  /** @critical Not now hides it and is remembered for 24 h, like the install overlay */
  it("Not now hides it; a dismissal under 24 h ago keeps it hidden", async () => {
    setDevice(UA_IOS_CHROME);
    const first = render(<InstallPrompt />);
    const notNow = await screen.findByText("Not now");
    await act(async () => {
      fireEvent.click(notNow);
    });
    await waitFor(() => expect(mockSetInstallPromptDismissed).toHaveBeenCalled());
    expect(screen.queryByTestId("open-in-safari")).not.toBeInTheDocument();
    first.unmount();

    mockGetInstallPromptDismissedTime.mockResolvedValue(Date.now() - 23 * 60 * 60 * 1000);
    render(<InstallPrompt />);
    await pastCalmCheck();
    expect(screen.queryByTestId("open-in-safari")).not.toBeInTheDocument();
  });
});
