// Runs RPC calls against a PGlite database the way PostgREST would, one at a time.
// Shared by the local dev server (Node) and the in-browser preview.
const FN_NAME = /^yep_[a-z_]+$/;
const ARG_NAME = /^p_[a-z_]+$/;

export function createRpcRunner(db) {
  let queue = Promise.resolve();
  return function rpc(fn, args = {}) {
    if (!FN_NAME.test(fn)) {
      return Promise.reject(new Error(`Invalid function name: ${fn}`));
    }
    const keys = Object.keys(args);
    for (const key of keys) {
      if (!ARG_NAME.test(key)) {
        return Promise.reject(new Error(`Invalid argument name: ${key}`));
      }
    }
    const params = keys.map((key) => {
      const value = args[key];
      return value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
    });
    const named = keys.map((key, i) => `${key} => $${i + 1}`).join(', ');
    const run = () => db.query(`select ${fn}(${named}) as r`, params).then((res) => res.rows[0].r);
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };
}

// Loads the schema, sets the operator PIN, imports data and switches to the anon role.
export async function prepareDatabase(db, { schemaSql, pin, data }) {
  await db.exec('create role anon nologin; create role authenticated nologin;');
  await db.exec(schemaSql);
  if (pin) {
    await db.query('select yep_set_pin($1)', [pin]);
  }
  if (data) {
    await db.query('select yep_admin_import($1, $2::jsonb, $3::jsonb)', [
      pin,
      JSON.stringify(data.members),
      JSON.stringify(data.prizes),
    ]);
  }
  await db.exec('set role anon');
}
