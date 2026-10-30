import { StaffRoleReconcileTask } from '../platform/cron/staff-role-reconcile.task'
import { runTask } from './utils/run-task'

void runTask(StaffRoleReconcileTask)
