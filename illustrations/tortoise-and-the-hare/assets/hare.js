/* The Tortoise and the Hare: one illustration per sentence (same contract as fox.js).
 * ctx = { tl, L, w, S, end }: w(word, nth) = start time of that word, end = sentence audio end.
 * Scenes are self-contained so the app can play any one sentence on its own (t0 = 0).
 * Anything animated with x/y/scale lives in a plain wrapper <g> (no transform attribute),
 * so GSAP never overwrites a drawn translate. */
window.SCENES = window.SCENES || {};
(function () {
  const wrap = (S, L) => S.g(L, {});
  const faceLeft = (el) => gsap.set(el, { scaleX: -1, transformOrigin: "50% 100%" });
  const lie = (tl, H, t, d = 0.45) => {
    tl.to(H.bob, { scaleY: 0.62, transformOrigin: "50% 100%", duration: d, ease: "power2.inOut" }, t);
    tl.to(H.ears, { rotation: 62, transformOrigin: "40% 100%", duration: d, ease: "power2.inOut" }, t);
    tl.to(H.legs, { opacity: 0, duration: d * 0.5 }, t);
  };
  const lyingNow = (H) => {
    gsap.set(H.bob, { scaleY: 0.62, transformOrigin: "50% 100%" });
    gsap.set(H.ears, { rotation: 62, transformOrigin: "40% 100%" });
    gsap.set(H.legs, { opacity: 0 });
    gsap.set(H.eyes, { opacity: 0 }); gsap.set(H.shut, { opacity: 1 });
  };
  const snore = (tl, Z, t, until) => {
    const reps = Math.max(1, Math.floor((until - t) / 1.6));
    Z.forEach((z, i) => tl.fromTo(z, { opacity: 0, y: 10 }, { opacity: 1, y: -24, duration: 0.8, yoyo: true, repeat: reps * 2 - 1, ease: "sine.inOut", immediateRender: false }, t + i * 0.35));
  };
  const check = (S, L, x, y) => S.lines(L, `M${x - 22} ${y} L ${x - 6} ${y + 18} L ${x + 26} ${y - 20}`, 7);

  window.SCENES.hare = [
    // 1 — "A hare was always boasting about how fast he could run."
    ({ tl, L, w, S, end }) => {
      S.tufts(L, [40, 300, 520, 880]);
      const m = S.mouse(L, 90), f = S.frog(L, 190);
      const H = S.hare(L, "h1", 380);
      const bub = wrap(S, L);
      S.speech(bub, 560, 600, 200, 150, 470, 720);
      S.bolt(bub, 560, 600, 1.2);
      const zoom = S.speed(L, 640, 840);
      S.hide([bub, zoom]);
      // "hare": ears twitch; "boasting": chest out, nose up, a lightning-bolt boast
      tl.to(H.ears, { rotation: 8, transformOrigin: "40% 100%", duration: 0.15, yoyo: true, repeat: 3 }, w("hare"));
      tl.to(H.bob, { scale: 1.08, transformOrigin: "50% 100%", duration: 0.4, ease: "back.out(2)" }, w("boasting"));
      S.look(tl, H, w("boasting"), -16, 0.4);
      S.pop(tl, bub, w("boasting") + 0.1, 0.45);
      tl.to(m, { rotation: -6, transformOrigin: "50% 100%", duration: 0.3 }, w("about"));
      tl.to(f, { y: -6, duration: 0.2, yoyo: true, repeat: 1 }, w("about"));
      // "fast": he zips off to the right; "run": dust where he stood
      S.fadeOut(tl, bub, w("fast") - 0.15, 0.2);
      tl.to(H.bob, { scale: 1, duration: 0.2 }, w("fast") - 0.15);
      S.look(tl, H, w("fast") - 0.15, 0, 0.2);
      S.dash(tl, H, w("fast"), 0.55, 760, zoom);
      const d = S.dust(L, 400, 950);
      S.hide(d); S.fadeIn(tl, d, w("fast") + 0.1, 0.15); S.fadeOut(tl, d, w("run"), 0.5);
      tl.to([m, f], { rotation: 8, transformOrigin: "50% 100%", duration: 0.2, yoyo: true, repeat: 1 }, w("fast") + 0.15);
      S.blink(tl, H, w("run") + 0.3);
      tl.set(H.grin, { opacity: 1 }, w("run")); tl.set(H.smile, { opacity: 0 }, w("run"));
      S.look(tl, H, end - 0.4, -10, 0.3);
    },

    // 2 — "I challenge anyone here to a race, he said."
    ({ tl, L, w, S, end }) => {
      S.tufts(L, [60, 460, 900]);
      const H = S.hare(L, "h2", 250);
      const crowd = [S.bird(L, 640), S.mouse(L, 760), S.frog(L, 880)];
      crowd.forEach(faceLeft);
      const bub = wrap(S, L);
      S.speech(bub, 500, 590, 230, 170, 400, 740);
      const fw = wrap(S, bub);
      const fl = S.flag(fw, 476, 0.7);
      gsap.set(fw, { y: -295 });
      S.hide([bub, ...crowd]);
      // he steps forward and points his paw out at everyone
      tl.set(H.front, { opacity: 0 }, w("challenge") - 0.1); S.pop(tl, H.point, w("challenge") - 0.1, 0.3);
      S.look(tl, H, w("challenge"), -10, 0.3);
      S.pop(tl, bub, w("challenge"), 0.45);
      crowd.forEach((c, i) => tl.fromTo(c, { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.35, ease: "back.out(2)", immediateRender: false }, w("anyone") + i * 0.22));
      // "race": the flag flaps, the onlookers hop
      tl.to(fl.cloth, { skewY: 10, transformOrigin: "0% 50%", duration: 0.14, yoyo: true, repeat: 7 }, w("race"));
      crowd.forEach((c, i) => tl.to(c, { y: -22, duration: 0.18, yoyo: true, repeat: 1, ease: "power2.out" }, w("race") + 0.1 + i * 0.1));
      tl.set(H.grin, { opacity: 1 }, w("said")); tl.set(H.smile, { opacity: 0 }, w("said"));
      tl.set(H.point, { opacity: 0 }, end); tl.set(H.front, { opacity: 1 }, end);
    },

    // 3 — "A slow tortoise quietly said, I accept your challenge."
    ({ tl, L, w, S, end }) => {
      S.tufts(L, [120, 520, 930]);
      const H = S.hare(L, "h3", 210);
      const b = S.bird(L, 60);
      const T = S.tortoise(L, "t3", 1060, undefined, 1.3, true);
      const bub = wrap(S, L);
      S.speech(bub, 640, 680, 150, 110, 700, 790);
      const ok = check(S, bub, 640, 680);
      S.hide([bub]); S.hide(ok);
      // "slow tortoise": he plods in from the right, slow and steady
      S.plod(tl, T, 0.1, w("I") - 0.3, 760, 0.42);
      tl.to(H.ears, { rotation: -14, transformOrigin: "40% 100%", duration: 0.3 }, w("tortoise"));
      S.look(tl, H, w("tortoise") + 0.2, 8, 0.3);
      // "quietly said, I accept": a small bubble, a calm nod, a tick
      S.pop(tl, bub, w("I") - 0.1, 0.4);
      tl.to(T.head, { y: 8, duration: 0.28, yoyo: true, repeat: 3, ease: "sine.inOut" }, w("accept"));
      S.pop(tl, ok, w("accept") + 0.1, 0.35);
      S.blink(tl, T, w("your"));
      // "challenge": hare's ears shoot up, the bird jumps
      tl.to(H.ears, { rotation: 0, scaleY: 1.12, transformOrigin: "40% 100%", duration: 0.25, ease: "back.out(3)" }, w("challenge"));
      tl.to(b, { y: -40, duration: 0.25, yoyo: true, repeat: 1, ease: "power2.out" }, w("challenge"));
      S.look(tl, H, w("challenge"), -6, 0.2);
      tl.to(H.bob, { x: -10, duration: 0.2 }, w("challenge") + 0.1);
    },

    // 4 — "The hare laughed and said, I could dance around you the whole way."
    ({ tl, L, w, S, end }) => {
      S.tufts(L, [80, 420, 900]);
      const T = S.tortoise(L, "t4", 560, undefined, 1.3, true);
      const H = S.hare(L, "h4", 270);
      const ha = S.laughLines(L, 410, 790);
      const mus = S.notes(L, [[420, 640], [600, 600], [790, 650], [500, 560]]);
      S.hide([ha, ...mus]);
      // "laughed": head back, big grin, shaking with laughter
      tl.set(H.grin, { opacity: 1 }, w("laughed") - 0.1); tl.set(H.smile, { opacity: 0 }, w("laughed") - 0.1);
      S.look(tl, H, w("laughed") - 0.1, -20, 0.25);
      tl.to(H.bob, { rotation: -3, transformOrigin: "50% 100%", duration: 0.09, yoyo: true, repeat: 9 }, w("laughed"));
      S.pop(tl, ha, w("laughed"), 0.3); S.fadeOut(tl, ha, w("I") - 0.2);
      S.look(tl, H, w("I") - 0.2, 0, 0.25);
      // "dance around you": he bounces right over the tortoise and back, music notes everywhere
      mus.forEach((n, i) => S.pop(tl, n, w("dance") + i * 0.18, 0.3));
      const t0 = w("dance"), t1 = w("way") + 0.5, half = (t1 - t0) / 2;
      S.hop(tl, H, t0, half, 780, 3, 160);
      tl.set(H.flip, { scaleX: -1, transformOrigin: "50% 50%" }, t0 + half);
      S.hop(tl, H, t0 + half, half, 300, 3, 160);
      tl.set(H.flip, { scaleX: 1 }, t1);
      // the tortoise doesn't budge: one slow blink
      S.blink(tl, T, w("whole"), 0.35);
      S.fadeOut(tl, mus, end, 0.4);
    },

    // 5 — "The animals marked out a course, and the race began."
    ({ tl, L, w, S, end }) => {
      const crowd = [S.bird(L, 520, undefined, 0.85), S.mouse(L, 640, undefined, 0.85), S.frog(L, 760, undefined, 0.85)];
      const path = S.course(L, 60, 900);
      const sw = wrap(S, L); const start = S.flag(sw, 70, 0.9);
      const fin = S.finish(L, 880);
      const H = S.hare(L, "h5", 150, undefined, 1.05);
      const T = S.tortoise(L, "t5", 300, undefined, 1.05);
      const zoom = S.speed(L, 1000, 830);
      S.hide([...crowd, sw, fin.el, H.el, T.el, zoom]);
      // "animals": the onlookers hop in; "marked out a course": the track draws itself, start flag + finish line
      crowd.forEach((c, i) => tl.fromTo(c, { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.35, ease: "back.out(2)", immediateRender: false }, w("animals") + i * 0.2));
      S.drawOn(tl, path.querySelector("path"), w("marked"), w("course") - w("marked"), 1200);
      S.pop(tl, sw, w("marked") + 0.2, 0.4);
      crowd.forEach((c, i) => tl.to(c, { rotation: -10, transformOrigin: "50% 100%", duration: 0.2, yoyo: true, repeat: 3 }, w("out") + i * 0.15));
      S.pop(tl, fin.el, w("course"), 0.45);
      // "and the race": the racers line up; "began": the flag flaps, the hare is gone in a flash
      S.pop(tl, H.el, w("and") - 0.2, 0.35); S.pop(tl, T.el, w("and"), 0.35);
      tl.to(start.cloth, { skewY: 12, transformOrigin: "0% 50%", duration: 0.12, yoyo: true, repeat: 5 }, w("race"));
      S.dash(tl, H, w("began"), 0.5, 1200, zoom);
      S.plod(tl, T, w("began") + 0.1, end - w("began") + 1, 380, 0.4);
      crowd.forEach((c, i) => tl.to(c, { y: -26, duration: 0.18, yoyo: true, repeat: 3, ease: "power2.out" }, w("began") + i * 0.08));
    },

    // 6 — "The hare dashed far ahead, then lay down to take a nap."
    ({ tl, L, w, S, end }) => {
      S.tufts(L, [200, 480, 940]);
      S.tree(L, 860, 1.05, false, 1);
      const T = S.tortoise(L, "t6", 20, undefined, 0.6);
      const H = S.hare(L, "h6", 120);
      const zoom = S.speed(L, 520, 840);
      const Z = S.zzz(L, 690, 860);
      S.hide([zoom, ...Z]);
      S.plod(tl, T, 0, end + 1, 90, 0.45);
      // "dashed far ahead": gone in a blur to the shade of the tree
      S.dash(tl, H, w("dashed") - 0.1, 0.6, 600, zoom);
      // "ahead": a smug look back at the tiny tortoise
      tl.set(H.flip, { scaleX: -1, transformOrigin: "50% 50%" }, w("ahead") + 0.1);
      tl.set(H.grin, { opacity: 1 }, w("ahead") + 0.1); tl.set(H.smile, { opacity: 0 }, w("ahead") + 0.1);
      tl.set(H.flip, { scaleX: 1 }, w("then"));
      tl.set(H.grin, { opacity: 0 }, w("then")); tl.set(H.smile, { opacity: 1 }, w("then"));
      // "lay down": he stretches out; "nap": eyes close, z z z
      lie(tl, H, w("lay"));
      tl.to(H.bob, { y: 4, duration: 0.2 }, w("down"));
      S.blink(tl, H, w("take"), 0.3);
      S.sleep(tl, H, w("nap") - 0.1);
      snore(tl, Z, w("nap"), end + 3);
    },

    // 7 — "The tortoise plodded on slowly, but he never once stopped."
    ({ tl, L, w, S, end }) => {
      S.tufts(L, [140, 380, 600]);
      const sw = wrap(S, L); const sun = S.sun(sw, 0, 0); gsap.set(sw, { x: 150, y: 560, scale: 0.6 });
      S.tree(L, 860, 1.05, false, 1);
      const H = S.hare(L, "h7", 640); lyingNow(H);
      const Z = S.zzz(L, 700, 860);
      const T = S.tortoise(L, "t7", 30, undefined, 1.15);
      // time passes: the sun creeps across the sky the whole sentence
      tl.to(sw, { x: 560, y: 520, duration: end + 1, ease: "none" }, 0);
      tl.to(sun.rays, { rotation: 60, transformOrigin: "50% 50%", duration: end + 1, ease: "none" }, 0);
      snore(tl, Z, 0.2, end + 2);
      // "plodded on slowly ... never once stopped": one long, unbroken walk past the sleeping hare
      S.plod(tl, T, 0.2, end + 1, 900, 0.42);
      tl.to(T.head, { rotation: -6, transformOrigin: "30% 80%", duration: 0.4 }, w("never"));
    },

    // 8 — "In the end, the slow tortoise won the race."
    ({ tl, L, w, S, end }) => {
      const crowd = [S.bird(L, 820), S.mouse(L, 885), S.frog(L, 945, undefined, 0.9)];
      crowd.forEach(faceLeft);
      const fin = S.finish(L, 600);
      const H = S.hare(L, "h8", 90, undefined, 1.0); lyingNow(H);
      const T = S.tortoise(L, "t8", 330, undefined, 1.2);
      const conf = S.confetti(L, 760, 660);
      S.hide(conf);
      // the tortoise crosses the line on "won", the ribbon snaps
      S.plod(tl, T, 0, w("won") + 0.6, 630, 0.36);
      tl.to(fin.left, { rotation: 60, transformOrigin: "0% 50%", duration: 0.35, ease: "power2.out" }, w("won"));
      tl.to(fin.right, { rotation: -60, transformOrigin: "100% 50%", duration: 0.35, ease: "power2.out" }, w("won"));
      // the crowd cheers, confetti, a gold medal
      crowd.forEach((c, i) => tl.to(c, { y: -34, duration: 0.2, yoyo: true, repeat: 5, ease: "power2.out" }, w("won") + i * 0.1));
      conf.forEach((c, i) => tl.fromTo(c, { opacity: 0, y: -60 }, { opacity: 1, y: 40 + (i % 4) * 20, duration: 1.2, ease: "power1.out", immediateRender: false }, w("won") + (i % 5) * 0.06));
      S.pop(tl, T.medal, w("race"), 0.45);
      // far behind, the hare wakes up with a start
      S.wake(tl, H, w("tortoise"));
      tl.to(H.bob, { scaleY: 1, duration: 0.3, ease: "back.out(2)" }, w("tortoise") + 0.1);
      tl.to(H.ears, { rotation: 0, duration: 0.3, ease: "back.out(3)" }, w("tortoise") + 0.1);
      tl.to(H.legs, { opacity: 1, duration: 0.15 }, w("tortoise") + 0.1);
      tl.to(H.el, { y: S.GROUND - 30, duration: 0.15, yoyo: true, repeat: 1 }, w("won"));
    },
  ];
})();
