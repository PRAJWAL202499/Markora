import React, { useLayoutEffect } from 'react';
import { Link } from 'react-router';
import {
  AndroidPreview, BeforePreview, HeroPreview, IllustrationIcon, OrganizationPreview,
  ReportPreview, ReviewPreview, ScanPreview, Wordmark,
} from './AttendanceIllustrations.jsx';
import './home.css';
import './illustrations.css';

function HomeNavigation() {
  return <header className="home-header">
    <div className="home-wrap home-nav-layout">
      <a className="home-nav-brand" href="#top" aria-label="Markora home"><Wordmark /></a>
      <nav className="home-nav" aria-label="Homepage">
        <a href="#our-story">Our Story</a>
        <a href="#how-it-works">How It Works</a>
        <a href="#download">Download</a>
      </nav>
      <Link className="home-button home-button-primary home-nav-action" to="/access">Open Dashboard</Link>
    </div>
  </header>;
}

function ChapterLabel({ number, title }) {
  return <div className="home-chapter-label">
    <span>Chapter {number}</span><span>{title}</span>
  </div>;
}

export function HomePage() {
  useLayoutEffect(() => {
    // On a direct visit, the browser can look for the fragment before React renders it.
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);

  return <div className="markora-home" id="top">
    <a className="home-skip-link" href="#home-content">Skip to content</a>
    <HomeNavigation />
    <main id="home-content" tabIndex={-1}>
      <section className="home-hero home-wrap" aria-labelledby="home-title">
        <div className="home-hero-copy">
          <h1 id="home-title">Make every <em>working day count.</em></h1>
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
              <li>Create an organization.</li>
              <li>Add outlets and employees.</li>
              <li>Assign shifts and pair kiosks.</li>
            </ol>
            <p>Upload a names-only Excel file for each outlet and shift. Markora generates employee IDs, usernames and temporary passwords for first sign-in.</p>
          </div>
          <OrganizationPreview />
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
          <ReviewPreview />
        </div>
      </section>

      <section className="home-chapter home-month" aria-labelledby="month-title">
        <div className="home-wrap home-split">
          <div className="home-chapter-copy">
            <ChapterLabel number="05" title="The end of the month" />
            <h2 id="month-title">Less counting. <em>More clarity.</em></h2>
            <p>Fern &amp; Kettle’s admins can see full days, half days, absences and holiday work in a live month-to-date report. Download Excel or CSV, or connect Dropbox for scheduled weekly detail and monthly summaries.</p>
          </div>
          <ReportPreview />
        </div>
      </section>

      <section className="home-chapter home-android" id="download" aria-labelledby="android-title">
        <div className="home-wrap home-split home-split-reversed">
          <div className="home-chapter-copy">
            <h2 id="android-title">Your working day. <em>In your pocket.</em></h2>
            <p>Check in, check out and see your attendance history in the Markora Android app.</p>
            <Link className="home-button home-button-primary" to="/download">
              <IllustrationIcon name="download" /> Download Android App
            </Link>
            <p className="home-download-note">Sign in with the credentials your organization gives you.</p>
          </div>
          <AndroidPreview />
        </div>
      </section>

      <section className="home-final home-dark" aria-labelledby="final-title">
        <div className="home-wrap">
          <h2 id="final-title">One workforce. <em>One Markora.</em></h2>
          <div className="home-actions">
            <Link className="home-button home-button-primary" to="/register">Create Organization</Link>
            <Link className="home-button home-button-outline" to="/access">Open Dashboard</Link>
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
