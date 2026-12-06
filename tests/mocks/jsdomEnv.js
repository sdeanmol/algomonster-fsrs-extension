const JSDOMEnvironment = require('jest-environment-jsdom').default;

/**
 * Custom Jest JSDOM environment for Jest 30 / JSDOM 26:
 * Exposes Node's global Fetch API classes (Response, Request, Headers, fetch)
 * into the JSDOM test context for CompressionStream/Response.blob() tests.
 */
class CustomJSDOMEnvironment extends JSDOMEnvironment {
  async setup() {
    await super.setup();
    if (typeof this.global.Response === 'undefined' && typeof Response !== 'undefined') {
      this.global.Response = Response;
    }
    if (typeof this.global.Request === 'undefined' && typeof Request !== 'undefined') {
      this.global.Request = Request;
    }
    if (typeof this.global.Headers === 'undefined' && typeof Headers !== 'undefined') {
      this.global.Headers = Headers;
    }
    if (typeof this.global.fetch === 'undefined' && typeof fetch !== 'undefined') {
      this.global.fetch = fetch;
    }
    if (typeof Blob !== 'undefined') {
      this.global.Blob = Blob;
    }
    this.global.__setTestUrl = (url) => {
      this.dom.reconfigure({ url });
    };
  }
}

module.exports = CustomJSDOMEnvironment;
