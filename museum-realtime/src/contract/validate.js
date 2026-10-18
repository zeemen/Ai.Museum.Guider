/**
 * 极简 JSON Schema 子集校验器（零依赖）。
 *
 * 支持关键字：type(含联合) / required / properties / additionalProperties /
 * enum / const / pattern / minimum / maximum / minLength / minItems / maxItems / items
 *
 * 生产环境应替换为 ajv 并复用同一份 contracts/*.schema.json；
 * 此处内联实现是为了让 W1 骨架在无网络环境下即可跑通 Contract Test。
 */

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  if (typeof value === 'number') return 'number';
  return typeof value;
}

function typeMatches(value, expected) {
  const actual = typeOf(value);
  if (expected === 'number') return actual === 'number' || actual === 'integer';
  return actual === expected;
}

/**
 * @param {*} value 待校验值
 * @param {object} schema JSON Schema（子集）
 * @param {string} path 当前路径（用于报错定位）
 * @param {string[]} errors 错误收集器
 * @returns {string[]} errors
 */
export function validate(value, schema, path = '$', errors = []) {
  if (!schema || typeof schema !== 'object') return errors;

  // type
  if (schema.type !== undefined) {
    const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!expected.some((t) => typeMatches(value, t))) {
      errors.push(`${path}: 类型应为 ${expected.join('|')}，实际 ${typeOf(value)}`);
      return errors; // 类型不符，后续关键字无意义
    }
  }

  // enum / const
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => Object.is(e, value))) {
    errors.push(`${path}: 值 ${JSON.stringify(value)} 不在枚举 ${JSON.stringify(schema.enum)} 内`);
  }
  if (schema.const !== undefined && !Object.is(schema.const, value)) {
    errors.push(`${path}: 值应为常量 ${JSON.stringify(schema.const)}`);
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: ${value} < 最小允许值 ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: ${value} > 最大允许值 ${schema.maximum}`);
    }
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: 字符串长度 ${value.length} < ${schema.minLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: 字符串 "${value}" 不匹配 /${schema.pattern}/`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: 数组元素 ${value.length} < ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${path}: 数组元素 ${value.length} > ${schema.maxItems}`);
    }
    if (schema.items) {
      value.forEach((item, i) => validate(item, schema.items, `${path}[${i}]`, errors));
    }
  }

  if (typeOf(value) === 'object') {
    const props = schema.properties || {};
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${path}: 缺少必填字段 "${key}"`);
    }
    for (const [key, childSchema] of Object.entries(props)) {
      if (key in value) validate(value[key], childSchema, `${path}.${key}`, errors);
    }
    if (schema.additionalProperties !== undefined) {
      const ap = schema.additionalProperties;
      for (const key of Object.keys(value)) {
        if (key in props) continue;
        if (ap === false) {
          errors.push(`${path}: 出现未声明字段 "${key}"`);
        } else if (ap && typeof ap === 'object') {
          // 对象形式：未在 properties 里声明的键，按该子 schema 校验（字典/map 语义）
          validate(value[key], ap, `${path}.${key}`, errors);
        }
      }
    }
  }

  return errors;
}

/** 便捷断言：返回 {valid, errors} */
export function isValid(value, schema) {
  const errors = validate(value, schema, '$', []);
  return { valid: errors.length === 0, errors };
}
