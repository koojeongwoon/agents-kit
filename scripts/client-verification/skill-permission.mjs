import path from 'node:path';

// A process-only permission set for one disposable Skill. Native permission
// defaults stay intact; no user settings or broad terminal grants are written.
export function fixtureSkillSettings(skillDirectory) {
  if (typeof skillDirectory !== 'string' || !path.isAbsolute(skillDirectory)
    || /[()\u0000-\u001f]/.test(skillDirectory) || skillDirectory.split(path.sep).includes('..')) {
    throw new Error('Fixture Skill permissions require a safe absolute directory');
  }
  return {permissions: {
    allow: ['SKILL.md', 'references/marker.txt'].map(file => `read_file(${path.join(skillDirectory, file)})`),
    deny: ['write_file(*)', 'command(*)', 'mcp(*)', 'read_url(*)', 'execute_url(*)']
  }};
}
