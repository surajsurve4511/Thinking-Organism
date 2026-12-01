"""Create/update an isolated Hermes profile. Never modify Hermes core or copy OAuth stores."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import yaml

parser = argparse.ArgumentParser()
parser.add_argument('--source', default='softwaredevloper', help='Existing Hermes profile supplying model/provider configuration')
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
profile = Path.home() / '.hermes' / 'profiles' / 'thinking-organism'
hermes = shutil.which('hermes')
if not hermes:
    raise SystemExit('Install Hermes Agent first: https://hermes-agent.nousresearch.com/docs')
if not profile.exists():
    subprocess.run([hermes, 'profile', 'create', 'thinking-organism',
                    '--no-alias', '--no-skills', '--description', 'Business agent with mathematical decision tools and sourced knowledge'], check=True)
config_path = profile / 'config.yaml'
config = yaml.safe_load(config_path.read_text()) or {}
source_path = Path.home() / '.hermes' / ('config.yaml' if args.source == 'default' else f'profiles/{args.source}/config.yaml')
if not source_path.exists():
    raise SystemExit(f'Source profile config not found: {source_path}. Use --source default or an existing profile.')
source = yaml.safe_load(source_path.read_text()) or {}
source_model = source.get('model', {})
if not isinstance(source_model, dict):
    raise SystemExit('Source profile must have a model mapping with default and provider fields.')
config['model'] = {k: source_model[k] for k in ['default', 'provider', 'base_url'] if k in source_model}
backup = profile / 'config.before-organism.yaml'
if not backup.exists():
    shutil.copy2(config_path, backup)
config['mcp_servers'] = {'thinking-organism': {
    'command': shutil.which('node'), 'args': [str(root / 'integrations/hermes/mcp-server.js')],
    'env': {'ORGANISM_URL': 'http://127.0.0.1:3900'}, 'connect_timeout': 30, 'timeout': 90,
    'tools': {'resources': False, 'prompts': False},
}}
# No terminal, sending, approval or outcome-labeling tool in this business profile.
config['platform_toolsets'] = {'cli': ['thinking-organism']}
config['agent'] = {**config.get('agent', {}), 'max_turns': 20, 'run_budget_seconds': 180,
                   'system_prompt': (root / 'integrations/hermes/SOUL.md').read_text()}
# Do not inherit arbitrary launch hooks or an unrelated coding assistant's prompts.
for key in ['hooks', 'plugins']:
    config.pop(key, None)
config_path.write_text(yaml.safe_dump(config, sort_keys=False))
os.chmod(config_path, 0o600)
shutil.copy2(root / 'integrations/hermes/SOUL.md', profile / 'SOUL.md')
print(json.dumps({'profile': 'thinking-organism', 'tools': 'thinking-organism', 'model': config.get('model', {}).get('default')}))
