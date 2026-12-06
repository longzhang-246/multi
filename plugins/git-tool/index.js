'use strict';

// Resource access is supplied by the authenticated host for one operation only.
const fields = Object.freeze({
  "status": [],
  "diff": [
    "staged"
  ],
  "log": [
    "limit"
  ],
  "branch-list": [],
  "branch-create": [
    "name"
  ],
  "add": [
    "files"
  ],
  "commit": [
    "message"
  ],
  "conflicts": []
});

exports.operations = Object.freeze(Object.keys(fields));
exports.run = (request, dispatch) => {
  if (typeof dispatch !== 'function') throw new Error('PLUGIN_AUTHORIZATION_REQUIRED');
  if (!request || typeof request.op !== 'string' || !Object.hasOwn(fields, request.op)) {
    throw new Error('PLUGIN_OPERATION_DENIED');
  }
  const allowed = fields[request.op];
  if (Object.keys(request).some(key => key !== 'op' && !allowed.includes(key))) {
    throw new Error('PLUGIN_REQUEST_FIELD_DENIED');
  }
  return dispatch(request);
};
