import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export function mountStoryMotion(home, selectSetupStep, selectReportStep) {
  const find = gsap.utils.selector(home);
  const media = gsap.matchMedia(home);
  let introPlayed = false;

  media.add({ desktop: '(min-width: 1024px) and (min-height: 720px)', all: 'all' }, ({ conditions }) => {
    const { desktop } = conditions;
    const [header] = find('.home-header');

    function chaptersBetween(trigger, start = 'top 84%', end = 'center 56%') {
      return gsap.timeline({ scrollTrigger: { trigger: find(trigger)[0], start, end, scrub: 0.55 } });
    }

    function phasedChapter(chapter, setStep, runway, milestones) {
      const [wrap] = find(`${chapter} > .home-wrap`);
      let activeStep;
      function syncStep({ progress }) {
        const step = Number(progress >= milestones[0]) + Number(progress >= milestones[1]);
        if (activeStep === step) return;
        activeStep = step;
        setStep(step);
      }

      return gsap.timeline({ scrollTrigger: {
        trigger: wrap,
        start: desktop ? () => `top ${Math.max(header.offsetHeight + 20, (window.innerHeight - wrap.offsetHeight) / 2)}px` : 'top 82%',
        end: desktop ? () => `+=${Math.round(window.innerHeight * runway)}` : 'bottom 55%',
        pin: desktop,
        anticipatePin: desktop ? 1 : 0,
        scrub: 0.5,
        onUpdate: syncStep,
        onRefresh: syncStep,
      } });
    }

    if (!introPlayed && window.scrollY < header.offsetHeight) {
      gsap.timeline({ defaults: { duration: 0.68, ease: 'power3.out' } })
        .from(find('.home-hero h1 > *, .home-intro > *'), { y: 16, opacity: 0, stagger: 0.09 })
        .from(find('.home-art--hero .preview-dashboard'), { y: 16, opacity: 0.65 }, 0.12)
        .from(find('.home-art--hero .preview-phone'), { y: 26, opacity: 0.65 }, 0.22);
    }
    introPlayed = true;

    chaptersBetween('.home-hero', 'top top', 'bottom top')
      .to(find('.home-art--hero .preview-dashboard'), { yPercent: -3, ease: 'none' }, 0)
      .to(find('.home-art--hero .preview-phone'), { yPercent: -7, ease: 'none' }, 0);

    chaptersBetween('.home-before')
      .fromTo(find('.preview-register'), { xPercent: -17, y: 19, rotation: -17 }, { xPercent: 0, y: 0, rotation: -9, duration: 0.75 }, 0)
      .fromTo(find('.preview-spreadsheet'), { xPercent: 18, y: 26, rotation: 13 }, { xPercent: 0, y: 0, rotation: 6, duration: 0.67 }, 0.14)
      .from(find('.preview-missing-note'), { y: 14, scale: 0.92, opacity: 0, duration: 0.32 }, 0.68);

    phasedChapter('.home-setup', selectSetupStep, 0.46, [0.32, 0.69])
      .from(find('.preview-organization'), { y: 15, scale: 0.95, duration: 0.4 }, 0);

    chaptersBetween('.home-morning')
      .from(find('.preview-kiosk'), { xPercent: -6, duration: 0.8 }, 0)
      .from(find('.home-art--scan .preview-phone'), { xPercent: 9, yPercent: 5, duration: 1 }, 0);

    chaptersBetween('.home-review')
      .from(find('.preview-review-row[data-selected] .preview-status'), { x: 8, duration: 0.55 });

    phasedChapter('.home-month', selectReportStep, 0.36, [0.4, 0.77])
      .fromTo(find('.preview-report-progress'), { scaleX: 0 }, { scaleX: 1, ease: 'none', duration: 0.44 }, 0)
      .from(find('.preview-report tbody td'), { y: 5, opacity: 0.25, stagger: 0.025, duration: 0.23 }, 0.24)
      .from(find('.preview-export-state'), { y: 5, opacity: 0.45, duration: 0.24 }, 0.76);

    chaptersBetween('.home-android')
      .from(find('.home-art--android .preview-phone--history'), { yPercent: 4 }, 0)
      .from(find('.home-art--android .preview-phone--today'), { yPercent: -4 }, 0);

    gsap.fromTo(find('.home-reading-progress'), { scaleX: 0 }, { scaleX: 1, ease: 'none', scrollTrigger: {
      start: 0, end: 'max', scrub: true, refreshPriority: -1,
    } });
  });

  ScrollTrigger.refresh();
  return () => media.revert();
}
