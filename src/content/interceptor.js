// Reel Outliers: network interceptor.
// Runs in the page's MAIN world at document_start, before Instagram's own code.
// It watches same-origin GraphQL / API responses, and forwards the ones that
// contain reel view counts ("play_count") to the isolated-world content script
// with window.postMessage. It never changes what the page sends or receives.
//
// Self-contained: no globals, cannot see the ReelOutliers namespace.
(() => {
  'use strict';

  const SOURCE = 'reel-outliers';
  const MARKER = '"play_count"';
  const MAX_BUFFER = 40;
  const MAX_BYTES = 8 * 1024 * 1024; // skip bodies bigger than ~8 MB
  const INSTALLED = Symbol.for('reel-outliers.interceptor');

  try {
    if (window[INSTALLED]) return;
    Object.defineProperty(window, INSTALLED, { value: true, enumerable: false });
  } catch (_) {
    return;
  }

  const buffer = [];
  let origin = '';
  try {
    origin = location.origin;
  } catch (_) {
    /* ignore */
  }

  function post(text) {
    try {
      window.postMessage({ source: SOURCE, type: 'payload', text }, origin || '*');
    } catch (_) {
      /* ignore */
    }
  }

  function forward(text) {
    try {
      if (typeof text !== 'string' || !text) return;
      if (text.length > MAX_BYTES) return;
      if (text.indexOf(MARKER) === -1) return;
      buffer.push(text);
      if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER);
      post(text);
    } catch (_) {
      /* ignore */
    }
  }

  // Cheap pre-filter: same origin, path looks like Instagram's data endpoints.
  function isInteresting(url) {
    try {
      if (url == null) return false;
      const u = new URL(String(url), location.href);
      if (u.origin !== location.origin) return false;
      const path = u.pathname;
      return path.indexOf('/graphql') !== -1 || path.indexOf('/api/v1/') !== -1;
    } catch (_) {
      return false;
    }
  }

  // Replay the buffer when the isolated-world script says it is listening.
  try {
    window.addEventListener('message', (event) => {
      try {
        if (event.source !== window) return;
        const data = event.data;
        if (!data || typeof data !== 'object') return;
        if (data.source !== SOURCE || data.type !== 'ready') return;
        buffer.slice().forEach(post);
      } catch (_) {
        /* ignore */
      }
    });
  } catch (_) {
    /* ignore */
  }

  // ---- XMLHttpRequest -------------------------------------------------------
  try {
    const XHR = window.XMLHttpRequest;
    const proto = XHR && XHR.prototype;
    if (proto && typeof proto.open === 'function' && typeof proto.send === 'function') {
      const origOpen = proto.open;
      const origSend = proto.send;
      const urls = new WeakMap();
      const hooked = new WeakSet();

      const onLoad = function () {
        try {
          const xhr = this;
          const rt = xhr.responseType;
          let text = null;
          if (rt === '' || rt === 'text') {
            text = xhr.responseText;
          } else if (rt === 'json') {
            text = xhr.response == null ? null : JSON.stringify(xhr.response);
          }
          if (typeof text === 'string') forward(text);
        } catch (_) {
          /* ignore */
        }
      };

      proto.open = function (method, url) {
        try {
          urls.set(this, url);
        } catch (_) {
          /* ignore */
        }
        return origOpen.apply(this, arguments);
      };

      proto.send = function () {
        try {
          if (!hooked.has(this) && isInteresting(urls.get(this))) {
            hooked.add(this);
            this.addEventListener('load', onLoad);
          }
        } catch (_) {
          /* ignore */
        }
        return origSend.apply(this, arguments);
      };
    }
  } catch (_) {
    /* ignore */
  }

  // ---- fetch ----------------------------------------------------------------
  try {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      const inspect = (response) => {
        try {
          if (!response || response.bodyUsed) return;
          const len = Number(response.headers && response.headers.get('content-length'));
          if (len && len > MAX_BYTES) return;
          response
            .clone()
            .text()
            .then(forward, () => {});
        } catch (_) {
          /* ignore */
        }
      };

      const wrapped = function (input, init) {
        const promise = origFetch.apply(this, arguments);
        try {
          let url = input;
          if (input && typeof input === 'object' && 'url' in input) url = input.url;
          if (isInteresting(url) && promise && typeof promise.then === 'function') {
            // Side branch only: the page gets the original promise untouched.
            promise.then(inspect, () => {});
          }
        } catch (_) {
          /* ignore */
        }
        return promise;
      };
      try {
        Object.defineProperty(wrapped, 'name', { value: 'fetch' });
        Object.defineProperty(wrapped, 'length', { value: origFetch.length });
      } catch (_) {
        /* ignore */
      }
      window.fetch = wrapped;
    }
  } catch (_) {
    /* ignore */
  }
})();
