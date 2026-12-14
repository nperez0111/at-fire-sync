import { sync } from '../../../../../sync/endpoint.ts'
import { read } from '../../../../../sync/operations.ts'

export default sync(read)
