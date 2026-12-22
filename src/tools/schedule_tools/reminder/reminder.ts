/**
 * 通用 Reminder 类：组合语义模型并生成可持久化的纯 JSON 数据。
 */

import { DeadlineDeliveryModel } from "./deadline_delivery/output";
import { ProgressCheckinModel } from "./progress_checkin/output";
import type { ConfiguredReminder, ReminderModelConfig } from "./types";

export class Reminder {
  readonly data: Readonly<ConfiguredReminder>;
  readonly models: readonly (ProgressCheckinModel | DeadlineDeliveryModel)[];

  constructor(data: ConfiguredReminder) {
    const seen = new Set<string>();
    const models = data.models.map((model) => {
      if (seen.has(model.type)) throw new RangeError("duplicate_reminder_model");
      seen.add(model.type);
      if (model.type === "progress_checkin") return new ProgressCheckinModel(model);
      if (model.type === "deadline_delivery" && data.ownerType === "task") return new DeadlineDeliveryModel(model);
      throw new RangeError("invalid_reminder_model");
    });
    if (models.length === 0) throw new RangeError("reminder_models_required");
    this.models = Object.freeze(models);
    this.data = Object.freeze({ ...data, models: data.models.map((model) => ({ ...model })) });
  }

  toJSON(): ConfiguredReminder {
    return { ...this.data, models: this.data.models.map((model: ReminderModelConfig) => ({ ...model })) };
  }
}
