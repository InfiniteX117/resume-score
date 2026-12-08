/**
 * 规则字段抽取的测试。
 *
 * 输入是「已经抽出来的正文」（extractPdfText 的输出），
 * 所以这里能稳定、可读地覆盖各种排版写法，不依赖具体 PDF。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseResumeText } from '../lib/parse/resume-fields.ts';

const RESUME = `张小明
出生年月：2004.12　电话：13800000000　邮箱：student@example.com
2023.09-2027.06示例工业大学专业：人工智能
主修课程： python数据分析、数字逻辑、机器学习、数据库原理、计算机组成原理、人工智能导论
2025.07-2025.08示例信息科技有限公司岗位： python开发工程师
实习期间参与多项大模型应用项目开发，使用 Python完成脚本开发、接口调用、数据处理工作：
1、参与大模型备案相关工作，使用 Python编写数据整理脚本，归集模型基础信息。
2、负责大模型 OCR识别项目开发，搭建端到端 OCR处理流水线。
在校期间完成以下项目：
1、职工考勤管理系统
基于 Python + PyQt5 + MySQL实现 MVC架构桌面考勤系统，完成数据库表设计，使用 Pytest完成功能测试。
2、 AI智能分析体验平台
参与 B/S多模态 AI体验 Web平台开发，独立实现文本摘要模块，使用 Flask封装后端接口。
熟练使用 Python进行后端开发、脚本编写、数据处理；
掌握 FastAPI，处理请求、跨域、参数校验；
熟练使用 MySQL，掌握建表、复杂查询、索引优化；
NLP自然语言处理：掌握 BERT预训练模型微调、NER命名实体识别。
本人为人热情大方，具备良好的职业技能；善于沟通和表达，文案能力强。
`;

test('标准简历：学校 / 专业 / 学历 / 课程 / 实习 / 项目 / 技能 都能抽到', () => {
  const parsed = parseResumeText(RESUME);
  const education = parsed.profile.education ?? {};

  assert.equal(education.school, '示例工业大学');
  assert.equal(education.major, '人工智能');
  assert.equal(education.degree, '本科');
  assert.deepEqual(education.relatedCourses, [
    'python数据分析',
    '数字逻辑',
    '机器学习',
    '数据库原理',
    '计算机组成原理',
    '人工智能导论',
  ]);

  const experiences = parsed.profile.experiences ?? [];
  assert.equal(experiences.length, 1);
  assert.equal(experiences[0]?.company, '示例信息科技有限公司');
  assert.equal(experiences[0]?.role, 'python开发工程师');
  assert.equal(experiences[0]?.kind, 'internship');
  assert.equal(experiences[0]?.start, '2025-07');
  assert.equal(experiences[0]?.end, '2025-08');
  assert.equal(experiences[0]?.months, 2);
  assert.ok((experiences[0]?.bullets ?? []).length >= 2, '实习要点没抽全');

  const projects = parsed.profile.projects ?? [];
  assert.equal(projects.length, 2, `项目数不对：${projects.map((p) => p.name).join(' / ')}`);
  assert.equal(projects[0]?.name, '职工考勤管理系统');
  assert.equal(projects[1]?.name, 'AI智能分析体验平台');

  const skills = (parsed.profile.skills ?? []).map((skill) => skill.name);
  assert.ok(skills.includes('Python'));
  assert.ok(skills.includes('MySQL'));
  assert.ok(skills.includes('FastAPI'));

  assert.ok(parsed.hits.length >= 6);
  assert.ok(parsed.hits.every((hit) => hit.label && hit.value && hit.source));
});

test('院校库有的学校直接给出层级；库外的学校只填名字并提示手选', () => {
  const inLibrary = parseResumeText('2022.09-2026.06南京大学 专业：软件工程\n');
  assert.equal(inLibrary.profile.education?.school, '南京大学');
  assert.equal(inLibrary.profile.education?.schoolTier, 'c9');

  const outside = parseResumeText('2022.09-2026.06某某职业技术学院 专业：计算机应用\n');
  const education = outside.profile.education ?? {};
  assert.equal(education.school, '某某职业技术学院');
  assert.equal(education.schoolTier, undefined);
  assert.ok(outside.notes.some((note) => note.includes('层级')), '应该提示手动指定层级');
});

test('独立学院不会被当成母体 985', () => {
  const parsed = parseResumeText('2022.09-2026.06南京大学金陵学院 专业：软件工程\n');
  assert.equal(parsed.profile.education?.schoolTier, 'minban');
  assert.notEqual(parsed.profile.education?.schoolTier, 'project985');
});

test('没有项目区标题时不硬猜项目', () => {
  const parsed = parseResumeText('2022.09-2026.06南京大学 专业：软件工程\n实习经历：某公司后端开发\n');
  assert.equal(parsed.profile.projects, undefined);
});

test('自我评价里的「文案」「沟通」不算技能，「编写脚本」也不会点亮文案', () => {
  const parsed = parseResumeText(
    ['熟练使用 Python 开发后端接口；', '使用 Python编写自动化测试脚本；', '本人善于沟通，文案能力强，具备良好的表达能力。', '自我评价：踏实肯干'].join('\n'),
  );
  const skills = (parsed.profile.skills ?? []).map((skill) => skill.name);
  assert.ok(skills.includes('Python'));
  assert.ok(!skills.includes('文案'), `不该出现文案：${skills.join(',')}`);
  assert.ok(!skills.includes('沟通表达'), `不该出现沟通表达：${skills.join(',')}`);
});

test('空文本不产生任何字段，也不报错', () => {
  const parsed = parseResumeText('   \n\n  ');
  assert.deepEqual(parsed.profile.education ?? {}, {});
  assert.equal(parsed.profile.experiences, undefined);
  assert.equal(parsed.profile.projects, undefined);
  assert.equal(parsed.hits.length, 0);
});
