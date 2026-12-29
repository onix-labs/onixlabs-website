import { holdFirstShowcaseTurn } from './hold-first-showcase-turn';
import { initialiseLazyVideo } from './initialise-lazy-video';
import { initialiseOutlineScrollspy } from './initialise-outline-scrollspy';
import { initialisePlatformDownload } from './initialise-platform-download';
import { initialiseThemeToggle } from './initialise-theme-toggle';
import { stepScreenStacks } from './step-screen-stacks';

initialiseThemeToggle();
initialiseLazyVideo();
void initialisePlatformDownload();
holdFirstShowcaseTurn();
stepScreenStacks();
initialiseOutlineScrollspy();
