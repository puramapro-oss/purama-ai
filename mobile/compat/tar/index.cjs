'use strict';
const { PassThrough, Writable } = require('node:stream');
const upstream = require('tar-upstream');

function extract(options = {}, files) {
  // Native tar 8 API, including its containment checks, is unchanged.
  if (options.file || options.input) return upstream.extract(options, files);
  if (options.sync) throw new TypeError('Legacy synchronous stream extraction is unsupported');
  const input = new PassThrough();
  // Consumers may abort the pipeline while the parser is active.
  input.on('error', () => {});
  let extraction;
  const sink = new Writable({
    write(chunk, encoding, callback) {
      input.write(chunk, encoding, callback);
    },
    final(callback) {
      input.end();
      extraction.then(() => callback(), callback);
    },
    destroy(error, callback) {
      input.destroy(error || undefined);
      callback(error);
    },
  });
  extraction = Promise.resolve().then(() => upstream.extract({ ...options, input }, files));
  extraction.catch(error => sink.destroy(error));
  return sink;
}

module.exports = { ...upstream, extract, x: extract };
