import React from "react";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import "@/i18n";
import InstallPrompt from "./InstallPrompt";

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
 * iPhone / iPad Safari: no beforeinstallprompt, so the same overlay shows on
 * its own and "Show how" opens the Add to Home Screen steps.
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
    mockGetInstallPromptDismissedTime.mockResolvedValue(null);
    mockSetInstallPromptDismissed.mockResolvedValue(undefined);
    mockAuth = null;
  });

  afterEach(() => {
    Object.defineProperty(global, "navigator", { value: originalNavigator, configurable: true, writable: true });
    mockAuth = null;
  });

  /** @critical signed out (sign-in screen): Show how opens the steps with the sign-in-once wording */
  it("shows without beforeinstallprompt and opens the signed-out steps", async () => {
    setDevice(UA_IOS26);
    mockAuth = { isAuthenticated: false };
    await act(async () => {
      render(<InstallPrompt />);
    });

    expect(await screen.findByText("Not now")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByText("Show how"));
    });

    expect(screen.getByTestId("ios-install-guide")).toBeInTheDocument();
    expect(
      screen.getByText("Then open MatchOps from its Home Screen icon and create your account or sign in only there."),
    ).toBeInTheDocument();
    // The overlay gives way to the steps.
    expect(screen.queryByText("Not now")).not.toBeInTheDocument();
  });

  /** @critical signed in: the steps end with "sign in again with the same email" */
  it("opens the signed-in steps when signed in, and closing them hides the overlay for 24 h", async () => {
    setDevice(UA_IOS26);
    mockAuth = { isAuthenticated: true };
    await act(async () => {
      render(<InstallPrompt />);
    });

    const install = await screen.findByText("Show how");
    await act(async () => {
      fireEvent.click(install);
    });
    expect(screen.getByText(/sign in again with the same email/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("ios-install-guide-close"));
    });
    expect(screen.queryByTestId("ios-install-guide")).not.toBeInTheDocument();
    expect(screen.queryByText("Show how")).not.toBeInTheDocument();
    await waitFor(() => expect(mockSetInstallPromptDismissed).toHaveBeenCalled());
  });

  /** @critical "Not now" hides it and is remembered for 24 h, as on Android */
  it("Not now hides it; a dismissal under 24 h ago keeps it hidden, an older one does not", async () => {
    setDevice(UA_IOS26);
    const first = render(<InstallPrompt />);
    const notNow = await screen.findByText("Not now");
    await act(async () => {
      fireEvent.click(notNow);
    });
    await waitFor(() => expect(mockSetInstallPromptDismissed).toHaveBeenCalled());
    expect(screen.queryByText("Show how")).not.toBeInTheDocument();
    first.unmount();

    mockGetInstallPromptDismissedTime.mockResolvedValue(Date.now() - 23 * 60 * 60 * 1000);
    const second = render(<InstallPrompt />);
    await act(async () => {});
    expect(screen.queryByText("Show how")).not.toBeInTheDocument();
    second.unmount();

    mockGetInstallPromptDismissedTime.mockResolvedValue(Date.now() - 25 * 60 * 60 * 1000);
    render(<InstallPrompt />);
    expect(await screen.findByText("Show how")).toBeInTheDocument();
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
    await act(async () => {});
    expect(screen.queryByText("Show how")).not.toBeInTheDocument();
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

  /** @critical Safari keeps the old install overlay; standalone, Android and desktop get neither */
  it.each([
    ["Safari (the install overlay instead)", UA_IOS_SAFARI, false],
    ["the home-screen app", UA_IOS_CHROME, true],
    ["Android Chrome", UA_ANDROID, false],
    ["the Play app (TWA)", UA_ANDROID, true],
  ])("does not show it in %s", async (_label, ua, standalone) => {
    setDevice(ua, { standalone });
    await act(async () => {
      render(<InstallPrompt />);
    });
    await act(async () => {});
    expect(screen.queryByTestId("open-in-safari")).not.toBeInTheDocument();
    expect(screen.queryByText("Copy link")).not.toBeInTheDocument();
    if (ua === UA_IOS_SAFARI) {
      expect(screen.getByText("Show how")).toBeInTheDocument();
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
    await act(async () => {
      fireEvent.click(await screen.findByText("Copy link"));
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
    await act(async () => {
      fireEvent.click(await screen.findByText("Copy link"));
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
    await act(async () => {});
    expect(screen.queryByTestId("open-in-safari")).not.toBeInTheDocument();
  });
});
