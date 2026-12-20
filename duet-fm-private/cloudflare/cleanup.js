import {purgeExpired} from "../lib/room-api.mjs";

// Also remove expired sessions when nobody is polling the site.
export default {
  async scheduled(event,env){
    await purgeExpired({first:(sql,args)=>env.DB.prepare(sql).bind(...args).first()});
  }
};
