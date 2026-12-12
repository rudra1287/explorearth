import { useEffect, useRef, useState, type FormEvent } from 'react';
import Globe from 'react-globe.gl';
import type { GlobeMethods } from 'react-globe.gl';
import { Mesh, MeshPhongMaterial, SphereGeometry, TextureLoader } from 'three';
import {
  Globe2, Compass, MapPin, Menu, X, Sun, Moon, Waves, Mountain,
  MessageCircle, ShieldCheck, ArrowRight, ArrowLeft, LockKeyhole, Sparkles,
  Eye, EyeOff, LoaderCircle
} from 'lucide-react';
import {
  AuthApiError,
  fetchCsrfToken,
  fetchCurrentUser,
  register,
  signIn,
  signOut,
  type AuthUser
} from './authApi';
import ChatDashboard from './ChatDashboard';
import FriendsPage from './FriendsPage';
import ProfilePage, { OtherUserProfilePage } from './ProfilePages';
import './App.css';

const CLOUD_TEXTURE_URL = 'https://raw.githubusercontent.com/jeromeetienne/threex.planets/master/images/earthcloudmap.jpg';

function getAuthErrorMessage(error: unknown): string {
  if (error instanceof AuthApiError) return error.message;
  return 'Unable to reach the authentication service. Try again shortly.';
}

function decodeRouteSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isPrivateUnlocked(): boolean {
  return localStorage.getItem('explorearth-private-unlocked') === 'true'
    || sessionStorage.getItem('explorearth-private-unlocked') === 'true';
}

function App() {
  const [dark, setDark] = useState(() => localStorage.getItem('explorearth-theme') !== 'light');
  const [unlocked, setUnlocked] = useState(isPrivateUnlocked);
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname);
  const [entering, setEntering] = useState(false);
  const [globeReady, setGlobeReady] = useState(false);
  const [cloudError, setCloudError] = useState(false);
  const [taps, setTaps] = useState(0);
  const [menu, setMenu] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [csrfToken, setCsrfToken] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const tapCount = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const [size, setSize] = useState(() => typeof window === 'undefined'
    ? 500
    : Math.min(window.innerWidth * (window.innerWidth <= 850 ? 0.9 : 0.42), 600));

  useEffect(() => {
    const handlePopState = () => setCurrentPath(window.location.pathname);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  function navigate(path: string) {
    const next = new URL(path, window.location.origin);
    window.history.pushState(null, '', `${next.pathname}${next.search}${next.hash}`);
    setCurrentPath(next.pathname);
    setMenu(false);
  }

  useEffect(() => {
    const resize = () => setSize(Math.min(
      window.innerWidth * (window.innerWidth <= 850 ? 0.9 : 0.42),
      600
    ));
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    localStorage.setItem('explorearth-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    if (!unlocked) return;

    let active = true;

    async function restoreSession() {
      try {
        const token = await fetchCsrfToken();
        const user = await fetchCurrentUser();
        if (!active) return;
        setCsrfToken(token);
        setAuthUser(user);
      } catch (error) {
        if (active) setAuthError(getAuthErrorMessage(error));
      } finally {
        if (active) setAuthReady(true);
      }
    }

    void restoreSession();
    return () => { active = false; };
  }, [unlocked]);

  useEffect(() => {
    if (!globeReady || !globeRef.current) return;

    const globe = globeRef.current;
    const scene = globe.scene();
    const loader = new TextureLoader();
    let cloudLayer: Mesh<SphereGeometry, MeshPhongMaterial> | null = null;
    let frame = 0;
    let disposed = false;
    const cloudTexture = loader.load(
      CLOUD_TEXTURE_URL,
      () => {
        if (disposed) {
          cloudTexture.dispose();
          return;
        }

        const radius = globe.getGlobeRadius();
        cloudLayer = new Mesh(
          new SphereGeometry(radius * 1.008, 64, 64),
          new MeshPhongMaterial({
            alphaMap: cloudTexture,
            color: 0xffffff,
            depthWrite: false,
            opacity: 0.38,
            transparent: true
          })
        );
        scene.add(cloudLayer);

        const rotateClouds = () => {
          if (!cloudLayer) return;
          cloudLayer.rotation.y += 0.00004;
          frame = requestAnimationFrame(rotateClouds);
        };
        frame = requestAnimationFrame(rotateClouds);
      },
      undefined,
      (error) => {
        console.error('Unable to load Earth cloud texture.', error);
        setCloudError(true);
      }
    );

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      if (cloudLayer) {
        scene.remove(cloudLayer);
        cloudLayer.geometry.dispose();
        cloudLayer.material.dispose();
      }
      cloudTexture.dispose();
    };
  }, [globeReady]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
  }, []);

  function earthTap() {
    if (unlockTimer.current) return;
    if (timer.current) clearTimeout(timer.current);
    tapCount.current += 1;
    setTaps(tapCount.current);

    if (tapCount.current === 5) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      tapCount.current = 0;
      setTaps(0);
      setEntering(true);
      setAuthReady(false);
      setAuthError('');
      localStorage.setItem('explorearth-private-unlocked', 'true');
      sessionStorage.setItem('explorearth-private-unlocked', 'true');
      unlockTimer.current = setTimeout(() => {
        unlockTimer.current = null;
        setEntering(false);
        setGlobeReady(false);
        setUnlocked(true);
      }, 1100);
      return;
    }

    timer.current = setTimeout(() => {
      tapCount.current = 0;
      setTaps(0);
    }, 4000);
  }

  function returnToEarth() {
    if (timer.current) clearTimeout(timer.current);
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
    timer.current = null;
    unlockTimer.current = null;
    setUnlocked(false);
    localStorage.removeItem('explorearth-private-unlocked');
    sessionStorage.removeItem('explorearth-private-unlocked');
    navigate('/');
    setEntering(false);
    setGlobeReady(false);
    setAuthUser(null);
    setAuthError('');
    setAuthNotice('');
    setPassword('');
    tapCount.current = 0;
    setTaps(0);
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError('');
    setAuthNotice('');

    const formData = new FormData(event.currentTarget);
    const username = String(formData.get('username') ?? '');
    const passwordValue = String(formData.get('password') ?? '');
    const remember = formData.get('remember') === 'on';
    const displayName = String(formData.get('displayName') ?? '');

    if (authMode === 'register' && passwordValue !== formData.get('confirmPassword')) {
      setAuthError('The passwords do not match.');
      return;
    }

    setAuthBusy(true);
    try {
      const token = csrfToken || await fetchCsrfToken();
      setCsrfToken(token);
      const user = authMode === 'register'
        ? await register(token, { username, displayName, password: passwordValue, remember })
        : await signIn(token, { username, password: passwordValue, remember });
      setAuthUser(user);
      setPassword('');
    } catch (error) {
      setAuthError(getAuthErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    if (!csrfToken) {
      setAuthError('Request verification is unavailable. Refresh and try again.');
      return;
    }

    setAuthBusy(true);
    setAuthError('');
    try {
      await signOut(csrfToken);
      setAuthUser(null);
      setAuthNotice('You have been signed out.');
      setAuthMode('login');
    } catch (error) {
      setAuthError(getAuthErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  const passwordStrength = [
    password.length >= 12,
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^a-zA-Z0-9]/.test(password)
  ].filter(Boolean).length;

  return (
    <main className={`app ${dark ? 'dark' : 'light'}${unlocked ? ' private-app' : ''}${entering ? ' entering' : ''}`}>
      <header className={`navbar${unlocked ? ' navbar-private' : ''}`}>
        {unlocked ? (
          <div className="brand private-brand" aria-label="Nova Connect private messaging">
            <MessageCircle size={25} />
            <span>NOVA CONNECT</span>
            <span className="private-badge">PRIVATE MESSAGING</span>
          </div>
        ) : (
          <>
            <a className="brand" href="#home">
              <Globe2 size={27} />
              <span>EXPL<span className="accent">O</span>REARTH</span>
            </a>

            <nav className={menu ? 'nav-links open' : 'nav-links'}>
              <a href="#home" onClick={() => setMenu(false)}>Home</a>
              <a href="#explore" onClick={() => setMenu(false)}>Explore</a>
              <a href="#discover" onClick={() => setMenu(false)}>Discover</a>
              <a href="#about" onClick={() => setMenu(false)}>About</a>
            </nav>
          </>
        )}

        <div className="nav-actions">
          {unlocked && (
            <button
              className="icon-button"
              onClick={returnToEarth}
              aria-label="Return to Earth Explorer"
              title="Return to Earth Explorer"
            >
              <ArrowLeft size={19} />
            </button>
          )}
          <button
            className="icon-button"
            onClick={() => setDark(!dark)}
            aria-label={`Switch to ${dark ? 'light' : 'dark'} theme`}
          >
            {dark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          {!unlocked && (
            <button
              className="icon-button mobile-menu"
              onClick={() => setMenu(!menu)}
              aria-label={menu ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menu}
            >
              {menu ? <X size={20} /> : <Menu size={20} />}
            </button>
          )}
        </div>
      </header>

      {entering && (
        <div className="earth-transition">
          <div className="transition-orb"><Globe2 size={62} /></div>
          <div className="transition-ring" />
          <p>PRIVATE SIGN-IN</p>
          <span>AUTHENTICATION REQUIRED</span>
        </div>
      )}

      {!unlocked ? (
        <>
          <section className="hero" id="home">
            <div className="hero-content">
              <div className="eyebrow"><span className="live-dot" /> EXPLORE THE WORLD</div>
              <h1>Discover our planet.<br /><span>Explore beyond.</span></h1>
              <p>
                Journey across continents, trace the edges of vast oceans, and
                discover the remarkable places that make our planet extraordinary.
              </p>
              <div className="hero-buttons">
                <a className="primary-button" href="#explore">
                  <Compass size={18} /> Start Exploring <ArrowRight size={17} />
                </a>
                <a className="secondary-button" href="#discover">Discover More</a>
              </div>
              <div className="stats">
                <div><strong>195</strong><span>Countries</span></div>
                <div><strong>7</strong><span>Continents</span></div>
                <div><strong>1</strong><span>Planet</span></div>
              </div>
            </div>

            <div className="globe-area" id="explore">
              <div className="globe-glow" />
              <div
                className={`globe-wrap${taps > 0 ? ' scanning' : ''}`}
                role="button"
                tabIndex={0}
                aria-label="Earth explorer. Activate five times to open private communications."
                onPointerDown={earthTap}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    earthTap();
                  }
                }}
              >
                <Globe
                  ref={globeRef}
                  width={size}
                  height={size}
                  backgroundColor="rgba(0,0,0,0)"
                  globeImageUrl="https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg"
                  bumpImageUrl="https://unpkg.com/three-globe/example/img/earth-topology.png"
                  backgroundImageUrl={null}
                  showAtmosphere
                  atmosphereColor="#69b9ff"
                  atmosphereAltitude={0.22}
                  animateIn
                  enablePointerInteraction
                  onGlobeReady={() => {
                    const controls = globeRef.current?.controls();

                    if (controls) {
                      controls.autoRotate = true;
                      controls.autoRotateSpeed = 0.35;
                      controls.enableDamping = true;
                      controls.dampingFactor = 0.08;
                      controls.minDistance = 120;
                      controls.maxDistance = 500;
                      controls.update();
                    }
                    setCloudError(false);
                    setGlobeReady(true);
                  }}
                />
              </div>
              <div className="globe-caption" aria-live="polite">
                <span className="live-dot" />
                {cloudError ? 'CLOUD LAYER UNAVAILABLE' : 'INTERACTIVE EARTH'}
              </div>
            </div>
          </section>

          <section className="discover" id="discover">
            <div className="section-heading">
              <span>EXPLORE OUR PLANET</span>
              <h2>A world waiting to be discovered.</h2>
              <p>From magnificent landscapes to the depths of our oceans, discover the beauty of Earth.</p>
            </div>
            <div className="feature-grid">
              <article className="feature-card">
                <Globe2 />
                <h3>Continents</h3>
                <p>Explore the landscapes, borders, and cultures of all seven continents.</p>
              </article>
              <article className="feature-card">
                <Waves />
                <h3>Oceans</h3>
                <p>Follow the vast blue networks that connect the continents and sustain life.</p>
              </article>
              <article className="feature-card">
                <MapPin />
                <h3>Remarkable Places</h3>
                <p>Find iconic destinations and the stories that give them meaning.</p>
              </article>
              <article className="feature-card">
                <Mountain />
                <h3>Natural Wonders</h3>
                <p>From towering peaks to ancient deserts, discover Earth’s living landscapes.</p>
              </article>
              <article className="feature-card">
                <Sparkles />
                <h3>Earth Science</h3>
                <p>Learn how our changing planet’s climate, geology, and ecosystems connect.</p>
              </article>
            </div>
          </section>

          <section className="about" id="about">
            <div className="about-icon"><Globe2 size={23} /></div>
            <div>
              <span>ABOUT EXPLOREARTH</span>
              <p>A window onto our home planet, built to make geographic discovery feel a little closer.</p>
            </div>
          </section>

          <footer className="footer">
            <a className="brand" href="#home"><Globe2 size={19} /> EXPLOREARTH</a>
            <nav aria-label="Footer navigation">
              <a href="#about">About</a>
              <a href="#discover">Exploration</a>
              <a href="#about">Privacy</a>
              <a href="mailto:hello@explorearth.example">Contact</a>
            </nav>
            <span>© 2026 Explorearth</span>
          </footer>
        </>
      ) : authUser ? (
        currentPath === '/friends' ? (
          <FriendsPage
            user={authUser}
            csrfToken={csrfToken}
            authBusy={authBusy}
            onNavigate={navigate}
            onSignOut={handleSignOut}
          />
        ) : currentPath === '/profile' || currentPath === '/settings' ? (
          <ProfilePage
            key={currentPath}
            user={authUser}
            csrfToken={csrfToken}
            authBusy={authBusy}
            onNavigate={navigate}
            onSignOut={handleSignOut}
            onProfileUpdated={setAuthUser}
            settingsPage={currentPath === '/settings'}
          />
        ) : currentPath.startsWith('/users/') ? (
          <OtherUserProfilePage
            key={currentPath}
            user={authUser}
            csrfToken={csrfToken}
            authBusy={authBusy}
            username={decodeRouteSegment(currentPath.slice('/users/'.length))}
            onNavigate={navigate}
            onSignOut={handleSignOut}
          />
        ) : (
          <ChatDashboard
            user={authUser}
            csrfToken={csrfToken}
            authBusy={authBusy}
            activeSection={currentPath === '/calls' ? 'calls' : 'chats'}
            onSignOut={handleSignOut}
            onProfileUpdated={setAuthUser}
            onNavigate={navigate}
          />
        )
      ) : (
        <section className="private-screen">
          <div className="login-card">
              <div className="private-icon"><MessageCircle size={29} /></div>
              <div className="secure-label"><ShieldCheck size={15} /> PRIVATE COMMUNICATION PORTAL</div>
              <h1>{authMode === 'login' ? 'Welcome back.' : 'Create your account.'}</h1>
              <p className="login-description">
                {authMode === 'login'
                  ? 'Sign in to access your private account.'
                  : 'Register to reserve your Explorearth username.'}
              </p>
              {!authReady ? (
                <div className="auth-loading" role="status">
                  <LoaderCircle className="loading-icon" size={18} /> Checking your secure session…
                </div>
              ) : (
                <>
                  {authError && <p className="auth-error" role="alert">{authError}</p>}
                  {authNotice && <p className="login-message" role="status">{authNotice}</p>}
                  <form onSubmit={handleAuthSubmit}>
                    {authMode === 'register' && (
                      <>
                        <label htmlFor="displayName">Display name</label>
                        <input
                          id="displayName"
                          name="displayName"
                          placeholder="How should we address you?"
                          autoComplete="name"
                          maxLength={50}
                          required
                        />
                      </>
                    )}
                    <label htmlFor="username">Username</label>
                    <input
                      id="username"
                      name="username"
                      placeholder="Enter your username"
                      autoComplete="username"
                      minLength={3}
                      maxLength={24}
                      required
                    />
                    <label htmlFor="password">Password</label>
                    <div className="password-field">
                      <input
                        id="password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Enter your password"
                        autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                        minLength={authMode === 'register' ? 12 : undefined}
                        maxLength={72}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        required
                      />
                      <button
                        className="password-toggle"
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    {authMode === 'register' && (
                      <>
                        <div className="password-strength" aria-live="polite">
                          <span className={`strength-meter strength-${passwordStrength}`} />
                          <span>{password.length === 0 ? 'Use at least 12 characters' : `Password strength: ${['weak', 'weak', 'fair', 'good', 'strong', 'strong'][passwordStrength]}`}</span>
                        </div>
                        <label htmlFor="confirmPassword">Confirm password</label>
                        <input
                          id="confirmPassword"
                          name="confirmPassword"
                          type={showPassword ? 'text' : 'password'}
                          placeholder="Re-enter your password"
                          autoComplete="new-password"
                          minLength={12}
                          maxLength={72}
                          required
                        />
                      </>
                    )}
                    <label className="remember-option">
                      <input type="checkbox" name="remember" />
                      Keep me signed in for 30 days
                    </label>
                    <button className="login-button" type="submit" disabled={authBusy}>
                      {authBusy
                        ? <LoaderCircle className="loading-icon" size={17} />
                        : <>{authMode === 'login' ? 'Sign In' : 'Create Account'} <ArrowRight size={17} /></>}
                    </button>
                  </form>
                  <button
                    className="auth-mode-toggle"
                    type="button"
                    onClick={() => {
                      setAuthMode(authMode === 'login' ? 'register' : 'login');
                      setAuthError('');
                      setAuthNotice('');
                      setPassword('');
                    }}
                  >
                    {authMode === 'login' ? 'New to Explorearth? Create an account' : 'Already registered? Sign in'}
                  </button>
                </>
              )}
              <div className="login-security"><LockKeyhole size={14} /> Your private space awaits.</div>
          </div>
        </section>
      )}
    </main>
  );
}

export default App;
