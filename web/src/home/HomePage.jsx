import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { androidRelease } from '../androidRelease.js';
import { DashboardAccessLink, useDashboardAccess } from '../AuthRoutes.jsx';
import {
  AndroidPreview, BeforePreview, HeroPreview, IllustrationIcon, OrganizationPreview,
  ReportPreview, ReviewPreview, ScanPreview, Wordmark,
} from './AttendanceIllustrations.jsx';
import './home.css';
import './illustrations.css';
import './story.css';

const setupSteps = ['Create an organization.', 'Add outlets and employees.', 'Assign shifts and pair kiosks.'];

function chapterFragment() {
  return document.getElementById(window.location.hash.slice(1));
}

function HomeNavigation({ dashboardAccess }) {
  return <header className="home-header">
    <div className="home-wrap home-nav-layout">
      <a className="home-nav-brand" href="#top" aria-label="Markora home"><Wordmark /></a>
      <nav className="home-nav" aria-label="Homepage">
        <a href="#our-story">Our Story</a>
        <a href="#how-it-works">How It Works</a>
        <a href="#download">Download</a>
      </nav>
      <DashboardAccessLink className="home-button home-button-primary home-nav-action" {...dashboardAccess} />
    </div>
    <div className="home-reading-progress" aria-hidden="true" />
  </header>;
}

function ChapterLabel({ number, title }) {
  return <div className="home-chapter-label">
    <span>Chapter {number}</span><span>{title}</span>
  </div>;
}

export function HomePage() {
  const home = useRef(null);
  const dashboardAccess = useDashboardAccess();
  const [setupStep, setSetupStep] = useState(2);
  const [reportStep, setReportStep] = useState(2);
  const [reviewOutcome, setReviewOutcome] = useState(null);

  useLayoutEffect(() => {
    // On a direct visit, the browser can look for the fragment before React renders it.
    chapterFragment()?.scrollIntoView();
  }, []);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: no-preference)');
    let generation = 0;
    let stopMotion;

    async function syncMotion() {
      const request = ++generation;
      if (!preference.matches) {
        stopMotion?.();
        stopMotion = undefined;
        setReportStep(2);
        return;
      }

      const motion = await import('./storyMotion.js').catch(() => null);
      const root = home.current;
      if (!motion || request !== generation || !root) return;
      const target = chapterFragment();
      const headerHeight = root.querySelector('.home-header').offsetHeight;
      const atTarget = target && Math.abs(target.getBoundingClientRect().top - headerHeight) <= 2;
      stopMotion = motion.mountStoryMotion(root, setSetupStep, setReportStep);
      // A desktop pin can add scroll space before an already aligned chapter link.
      if (atTarget) target.scrollIntoView();
    }

    syncMotion();
    preference.addEventListener('change', syncMotion);
    return () => {
      generation++;
      preference.removeEventListener('change', syncMotion);
      stopMotion?.();
    };
  }, []);

  return <div className="markora-home" id="top" ref={home}>
    <a className="home-skip-link" href="#home-content">Skip to content</a>
    <HomeNavigation dashboardAccess={dashboardAccess} />
    <main id="home-content" tabIndex={-1}>
      <section className="home-hero home-wrap" aria-labelledby="home-title">
        <div className="home-hero-copy">
          <h1 id="home-title"><span>Make every</span> <em>working day count.</em></h1>
          <div className="home-intro">
            <p>From the first check-in to the final monthly report. One connected attendance workspace for your entire workforce.</p>
            <div className="home-actions">
              <Link className="home-button home-button-primary" to="/register">Get Started</Link>
              <a className="home-button home-button-outline" href="#our-story">Explore <IllustrationIcon name="down" /></a>
            </div>
          </div>
        </div>
        <HeroPreview />
      </section>

      <section className="home-chapter home-before" id="our-story" aria-labelledby="before-title">
        <div className="home-wrap home-split">
          <div className="home-chapter-copy">
            <ChapterLabel number="01" title="Before Markora" />
            <h2 id="before-title">Work shouldn't begin with paperwork.</h2>
            <p>At Fern &amp; Kettle, each outlet kept its own attendance register. Managers copied the entries into separate spreadsheets and chased forgotten checkouts. By month-end, even a simple question took three files to answer.</p>
          </div>
          <BeforePreview />
        </div>
      </section>

      <section className="home-chapter home-setup" id="how-it-works" aria-labelledby="setup-title">
        <div className="home-wrap home-split home-split-reversed">
          <div className="home-chapter-copy">
            <ChapterLabel number="02" title="A fresh start" />
            <h2 id="setup-title">Bring everyone together.</h2>
            <ol className="home-setup-steps">
              {setupSteps.map((title, index) => <li key={title}>
                <button type="button" aria-controls="setup-preview" aria-pressed={setupStep === index} onClick={() => setSetupStep(index)}>{title}</button>
              </li>)}
            </ol>
            <p>Upload a names-only Excel file for each outlet and shift. Markora generates employee IDs, usernames and temporary passwords for first sign-in.</p>
          </div>
          <OrganizationPreview step={setupStep} />
        </div>
      </section>

      <section className="home-chapter home-morning home-dark" aria-labelledby="morning-title">
        <div className="home-wrap home-split">
          <div className="home-chapter-copy">
            <ChapterLabel number="03" title="The working day begins" />
            <time className="home-chapter-time" dateTime="08:00">08:00 AM</time>
            <h2 id="morning-title">Walk in. Scan. <em>You're in.</em></h2>
            <p>At Indiranagar, Asha uses her approved Android phone to scan the outlet kiosk’s rotating QR code. Employees scan again to check out. Markora validates each scan on the server before recording attendance.</p>
          </div>
          <ScanPreview />
        </div>
      </section>

      <section className="home-chapter home-review" aria-labelledby="review-title">
        <div className="home-wrap">
          <div className="home-split home-review-copy">
            <div className="home-chapter-copy">
              <ChapterLabel number="04" title="Beyond the perfect day" />
              <time className="home-chapter-time" dateTime="17:00">05:00 PM</time>
              <h2 id="review-title">Real life happens. <em>Stay in control.</em></h2>
            </div>
            <p>Ravi leaves early. Meera misses her checkout window. Both records go to review. Admins can correct attendance, decide how each day counts and give a reason. Markora keeps a history of who changed what and why.</p>
          </div>
          <ReviewPreview outcome={reviewOutcome} onResolve={setReviewOutcome} />
        </div>
      </section>

      <section className="home-chapter home-month" aria-labelledby="month-title">
        <div className="home-wrap home-split">
          <div className="home-chapter-copy">
            <ChapterLabel number="05" title="The end of the month" />
            <h2 id="month-title">Less counting. <em>More clarity.</em></h2>
            <p>Fern &amp; Kettle’s admins can see full days, half days, absences and holiday work in a live month-to-date report. Download Excel or CSV, or connect Dropbox for scheduled weekly detail and monthly summaries.</p>
          </div>
          <ReportPreview step={reportStep} outcome={reviewOutcome} />
        </div>
      </section>

      <section className="home-chapter home-android" id="download" aria-labelledby="android-title">
        <div className="home-wrap home-split home-split-reversed">
          <div className="home-chapter-copy">
            <h2 id="android-title">Your working day. <em>In your pocket.</em></h2>
            <p>Check in, check out and see your attendance history in the Markora Android app.</p>
            {androidRelease ? <a className="home-button home-button-primary" href={androidRelease.url}>
              <IllustrationIcon name="download" /> Download Android App
            </a> : <Link className="home-button home-button-primary" to="/download">
              <IllustrationIcon name="download" /> Download Android App
            </Link>}
            <p className="home-download-note">Sign in with the credentials your organization gives you.{androidRelease && <> <Link to="/download">Installation help</Link></>}</p>
          </div>
          <AndroidPreview />
        </div>
      </section>

      <section className="home-final home-dark" aria-labelledby="final-title">
        <div className="home-wrap">
          <h2 id="final-title">One workforce. <em>One Markora.</em></h2>
          <div className="home-actions">
            <Link className="home-button home-button-primary" to="/register">Create Organization</Link>
            <DashboardAccessLink className="home-button home-button-outline" {...dashboardAccess} />
          </div>
        </div>
      </section>
    </main>
    <footer className="home-footer home-dark">
      <div className="home-wrap home-footer-layout">
        <a href="#top" aria-label="Markora home"><Wordmark /></a>
        <span>© {new Date().getFullYear()} Markora</span>
      </div>
    </footer>
  </div>;
}
