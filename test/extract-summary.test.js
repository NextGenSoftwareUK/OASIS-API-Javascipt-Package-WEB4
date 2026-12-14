'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { extractControllers } = require('../scripts/extract-endpoints.js');

// A summary may start on the <summary> line or end on the </summary> line; neither part may be dropped.
test('a summary that spans lines keeps the text on its opening and closing lines', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oasis-sdk-summary-'));
  try {
    fs.writeFileSync(path.join(dir, 'SampleController.cs'), [
      'namespace Sample',
      '{',
      '    [Route("api/sample")]',
      '    public class SampleController : ControllerBase',
      '    {',
      '        /// <summary>Opens on the tag line',
      '        /// and closes on the tag line.</summary>',
      '        [HttpPost("one")]',
      '        public OASISResult<string> One([FromBody] OneRequest request) { return null; }',
      '',
      '        /// <summary>',
      '        /// Classic three-line form.',
      '        /// </summary>',
      '        [HttpPost("two")]',
      '        public OASISResult<string> Two([FromBody] OneRequest request) { return null; }',
      '    }',
      '}',
      ''
    ].join('\n'));
    const ops = Object.fromEntries(extractControllers(dir).get('SampleController.cs').ops);
    assert.strictEqual(ops.One.summary, 'Opens on the tag line and closes on the tag line.');
    assert.strictEqual(ops.Two.summary, 'Classic three-line form.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
