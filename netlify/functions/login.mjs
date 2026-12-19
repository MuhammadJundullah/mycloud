import {makeHandler} from '../../server/api.mjs'
export const config={
  path:'/api/login',
  rateLimit:{windowLimit:6,windowSize:60,aggregateBy:['ip','domain']}
}
export default makeHandler(process.env)
