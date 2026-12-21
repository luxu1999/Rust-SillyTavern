import '@fortawesome/fontawesome-free/css/all.min.css';
import '@/compat/stCompatUi.css';
import lodash from 'lodash';
import Fuse from 'fuse.js';
import DOMPurify from 'dompurify';
import localforage from 'localforage';
import Handlebars from 'handlebars';
import Bowser from 'bowser';
import DiffMatchPatch from 'diff-match-patch';
import showdown from 'showdown';
import moment from 'moment';
import seedrandom from 'seedrandom';
import * as Popper from '@popperjs/core';
import morphdom from 'morphdom';
import { toggle as slideToggle } from 'slidetoggle';
import * as yaml from 'yaml';
import { gzipSync, gzip } from 'fflate';
import { sha256 } from 'js-sha256';

export interface StLibExports {
  lodash: typeof lodash;
  Fuse: typeof Fuse;
  DOMPurify: typeof DOMPurify;
  localforage: typeof localforage;
  Handlebars: typeof Handlebars;
  Bowser: typeof Bowser;
  DiffMatchPatch: typeof DiffMatchPatch;
  showdown: typeof showdown;
  moment: typeof moment;
  seedrandom: typeof seedrandom;
  Popper: typeof Popper;
  morphdom: typeof morphdom;
  slideToggle: typeof slideToggle;
  yaml: typeof yaml;
  gzipSync: typeof gzipSync;
  gzip: typeof gzip;
  sha256: typeof sha256;
}

/**
 * Lazy-loaded SillyTavern `/lib.js` compatibility bundle.
 * Loaded ONLY when ST-Compat legacy extension support is enabled, keeping default startup lean.
 */
export function buildStLibBundle(): StLibExports {
  return {
    lodash,
    Fuse,
    DOMPurify,
    localforage,
    Handlebars,
    Bowser,
    DiffMatchPatch,
    showdown,
    moment,
    seedrandom,
    Popper,
    morphdom,
    slideToggle,
    yaml,
    gzipSync,
    gzip,
    sha256,
  };
}
