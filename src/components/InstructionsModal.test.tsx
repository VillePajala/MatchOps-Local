import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import InstructionsModal from './InstructionsModal';
import { resetLabsForTests, setLabsEnabled } from '@/utils/labs';
import { FEATURE_VIDEOS, featureVideoEmbedUrl } from '@/config/featureVideos';

let mockLayout: 'basic' | 'full' | undefined = 'full';
jest.mock('@/hooks/useAppLayout', () => ({ useAppLayout: () => mockLayout }));

const renderModal = (isOpen = true) =>
  render(
    <I18nextProvider i18n={i18n}>
      <InstructionsModal isOpen={isOpen} onClose={jest.fn()} />
    </I18nextProvider>,
  );

/** Sections start collapsed (titles only); tap a title to read it. */
const expand = (title: string) => fireEvent.click(screen.getByRole('button', { name: title }));

describe('InstructionsModal ("How it works", two-level rebuild)', () => {
  beforeEach(() => { mockLayout = 'full'; });

  it('basic layout: describes the basic Home, not the four tabs or tip2', () => {
    mockLayout = 'basic';
    renderModal();
    expand(i18n.t('appGuide.homeTitle', 'Home — your club hub'));
    expect(screen.getByText(i18n.t('appGuide.homeBasicNextGame'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('appGuide.homeBasicTeam'))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('appGuide.homeGamesTab'))).not.toBeInTheDocument();
    expect(screen.queryByText(i18n.t('appGuide.homeStatsTab'))).not.toBeInTheDocument();
    expand(i18n.t('instructionsModal.tips.title'));
    expect(screen.queryByText(i18n.t('instructionsModal.tips.tip2'))).not.toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    const { container } = renderModal(false);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows only the section titles until one is tapped', () => {
    renderModal();
    const title = i18n.t('appGuide.homeTitle', 'Home — your club hub');
    const header = screen.getByRole('button', { name: title });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(i18n.t('appGuide.homeGamesTab'))).not.toBeInTheDocument();
    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(i18n.t('appGuide.homeGamesTab'))).toBeInTheDocument();
    fireEvent.click(header);
    expect(screen.queryByText(i18n.t('appGuide.homeGamesTab'))).not.toBeInTheDocument();
  });

  it('leads with the Home club-hub section describing the four tabs + gear', () => {
    renderModal();
    expand(i18n.t('appGuide.homeTitle', 'Home — your club hub'));
    expect(screen.getByText(i18n.t('appGuide.homeTitle', 'Home — your club hub'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('appGuide.homeGamesTab'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('appGuide.homeTeamTab'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('appGuide.homeCompetitionsTab'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('appGuide.homeStatsTab'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('appGuide.homeGear'))).toBeInTheDocument();
  });

  it('keeps the Match Mode field sections and the slim match menu', () => {
    renderModal();
    expect(screen.getByText(i18n.t('firstGameGuide.fieldTitle'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('appGuide.matchMenuTitle', 'The match menu'))).toBeInTheDocument();
    expand(i18n.t('appGuide.matchMenuTitle', 'The match menu'));
    expect(screen.getByText(i18n.t('firstGameGuide.backHomeTip'))).toBeInTheDocument();
  });

  it('no longer describes the old single-screen "open the Menu" model', () => {
    renderModal();
    // The retired sections' headings must be gone.
    expect(screen.queryByText(i18n.t('firstGameGuide.otherFeatures', 'Other Features'))).not.toBeInTheDocument();
    expect(screen.queryByText('Using the menu')).not.toBeInTheDocument();
  });

  it('describes select-and-place, quick goals and finishing, without tour or drag wording', () => {
    renderModal();
    expand(i18n.t('firstGameGuide.fieldTitle'));
    expect(screen.getByText(i18n.t('firstGameGuide.fieldPlace'))).toBeInTheDocument();
    expand(i18n.t('firstGameGuide.clockTitle'));
    expect(screen.getByText(i18n.t('firstGameGuide.clockGoal'))).toBeInTheDocument();
    expand(i18n.t('firstGameGuide.finishTitle'));
    // Plain voice notes (on the phone only) are for everyone, so the mic tip
    // stays; dictating the report and AI drafts are behind the labs switch
    // (off by default), so the guide describes a typed report.
    expect(screen.getByText(i18n.t('firstGameGuide.dictationTip'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('firstGameGuide.finishReportTyped'))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('firstGameGuide.finishReport'))).not.toBeInTheDocument();
    expect(screen.queryByText(/drag|raaha/i)).not.toBeInTheDocument();
  });

  it('with the labs switch on, the report line mentions dictation and AI drafts', () => {
    setLabsEnabled(true);
    try {
      renderModal();
      expand(i18n.t('firstGameGuide.finishTitle'));
      expect(screen.getByText(i18n.t('firstGameGuide.finishReport'))).toBeInTheDocument();
      expect(screen.queryByText(i18n.t('firstGameGuide.finishReportTyped'))).not.toBeInTheDocument();
    } finally {
      setLabsEnabled(false);
      resetLabsForTests();
    }
  });

  /** Opened from Pelikirja's steps editor, the Vaiheet line says what its "+" does; the drill's line stays. */
  it('"Draw a drill" has a Vaiheet line per editor: the drill editor\'s and the steps editor\'s', async () => {
    await i18n.changeLanguage('fi');
    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <InstructionsModal isOpen onClose={jest.fn()} section="drawDrill" />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('guide-draw-phases')).toHaveTextContent('Vaiheet: + lisää vaiheen, jossa pelaajat ovat samoilla paikoilla.');
    unmount();
    render(
      <I18nextProvider i18n={i18n}>
        <InstructionsModal isOpen onClose={jest.fn()} section="drawDrill" drawMode="concept" />
      </I18nextProvider>,
    );
    const line = screen.getByTestId('guide-draw-phases');
    expect(line).toHaveTextContent(i18n.t('appGuide.draw.phasesConcept'));
    expect(line).not.toHaveTextContent('samoilla paikoilla');
  });

  /** The drill editor's section (owner-approved r9, 2026-12-13): after Treenit, with the "Uusi" badge, 13 lines. */
  it('"Draw a drill" is in both languages after Training, with a New badge; opened at it, it starts open', async () => {
    for (const lng of ['fi', 'en']) {
      await i18n.changeLanguage(lng);
      const { unmount } = render(
        <I18nextProvider i18n={i18n}>
          <InstructionsModal isOpen onClose={jest.fn()} section="drawDrill" />
        </I18nextProvider>,
      );
      const section = screen.getByTestId('guide-draw-drill');
      expect(section).toHaveAttribute('data-open', 'true');
      expect(section).toHaveTextContent(lng === 'fi' ? 'Piirrä harjoite' : 'Draw a drill');
      expect(section).toHaveTextContent(lng === 'fi' ? 'Uusi' : 'New');
      expect(section.querySelectorAll('li')).toHaveLength(21);
      expect(section).toHaveTextContent(lng === 'fi' ? 'se asettuu viivalle verkko ulospäin' : 'it sits on the line, the net facing out');
      // Owner r21: the eighth is shown in portrait, its goal end on the right.
      expect(section).toHaveTextContent(
        lng === 'fi'
          ? 'Neljänneksen kuvassa maalipää on aina ylhäällä ja kahdeksanneksen kuvassa oikealla'
          : "A quarter's picture always has the goal end at the top and an eighth's on the right",
      );
      expect(section).toHaveTextContent(lng === 'fi' ? 'pieni sali 30 × 15 m' : 'a small hall 30 × 15 m');
      expect(section).toHaveTextContent(lng === 'fi' ? 'monistaa vaiheen nuolineen' : 'duplicate the phase with its arrows');
      // Right after the Training section.
      const titles = Array.from(document.querySelectorAll('section > button')).map((b) => b.textContent);
      const training = titles.findIndex((x) => x === i18n.t('appGuide.trainingTitle'));
      expect(titles[training + 1]).toContain(i18n.t('appGuide.drawTitle'));
      unmount();
    }
    await i18n.changeLanguage('fi');
  });

  it('opened normally, "Draw a drill" starts closed like every section', () => {
    renderModal();
    expect(screen.getByTestId('guide-draw-drill')).not.toHaveAttribute('data-open');
  });
});

/** r28 O2 (owner option B): a "Videos" section first, closed like the rest, both videos in the app's language. */
describe('InstructionsModal: the Videos section', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  /** r33 T10: the videos play in the app's own full-screen player. */
  it('is the first section, closed; open, it lists the videos, which play in the app', () => {
    renderModal();
    const section = screen.getByTestId('guide-videos');
    expect(screen.getByTestId('instructions-modal').querySelector('section')).toBe(section);
    expect(section).not.toHaveAttribute('data-open');
    expand(i18n.t('appGuide.videosTitle'));
    const match = screen.getByTestId('guide-video-ottelupaiva');
    const treenit = screen.getByTestId('guide-video-treenit');
    const draw = screen.getByTestId('guide-video-drawDrill');
    expect(match).toHaveAttribute('href', FEATURE_VIDEOS.ottelupaiva.en.url);
    expect(match).toHaveTextContent(`Match dayVideo · ${FEATURE_VIDEOS.ottelupaiva.en.length}`);
    expect(treenit).toHaveAttribute('href', FEATURE_VIDEOS.treenit.en.url);
    expect(treenit).not.toHaveAttribute('target');
    expect(treenit).toHaveTextContent(`TrainingVideo · ${FEATURE_VIDEOS.treenit.en.length}`);
    expect(draw).toHaveAttribute('href', FEATURE_VIDEOS.drawDrill.en.url);
    expect(draw).toHaveTextContent(`Draw a drillVideo · ${FEATURE_VIDEOS.drawDrill.en.length}`);
    fireEvent.click(draw);
    expect(screen.getByTestId('video-player-frame')).toHaveAttribute('src', featureVideoEmbedUrl(FEATURE_VIDEOS.drawDrill.en));
    fireEvent.click(screen.getByTestId('video-player-close'));
    expect(screen.queryByTestId('video-player-frame')).not.toBeInTheDocument();
    expect(screen.getByTestId('instructions-modal')).toBeInTheDocument();
  });

  it('in Finnish: the Finnish uploads', async () => {
    await i18n.changeLanguage('fi');
    renderModal();
    expand('Videot');
    expect(screen.getByTestId('guide-video-ottelupaiva')).toHaveAttribute('href', FEATURE_VIDEOS.ottelupaiva.fi.url);
    expect(screen.getByTestId('guide-video-ottelupaiva')).toHaveTextContent(`OttelupäiväVideo · ${FEATURE_VIDEOS.ottelupaiva.fi.length}`);
    expect(screen.getByTestId('guide-video-treenit')).toHaveAttribute('href', FEATURE_VIDEOS.treenit.fi.url);
    expect(screen.getByTestId('guide-video-treenit')).toHaveTextContent(`TreenitVideo · ${FEATURE_VIDEOS.treenit.fi.length}`);
    expect(screen.getByTestId('guide-video-drawDrill')).toHaveAttribute('href', FEATURE_VIDEOS.drawDrill.fi.url);
  });
});
