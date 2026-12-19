#!/usr/bin/env python3
"""Liest die Entitäten des fertigen Images (firmware/eqiva-smart-lock-c3.yaml -> packages/) und schreibt demo-meta.js.

Aus den Paketen kommen Name, Art, Auswahllisten, Zahlengrenzen und Startwerte; so bleibt die Demo mit der Firmware
deckungsgleich. Aufruf: python3 gen-meta.py <Ausgabedatei>   (braucht PyYAML)
"""
import json, re, sys, yaml, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAKETE = ['core', 'fingerprint', 'status-led', 'schedule', 'large-flash']
DOMAINS = ['lock', 'select', 'number', 'text', 'switch', 'button', 'text_sensor', 'sensor', 'binary_sensor']


class Loader(yaml.SafeLoader):
    pass


def tag(loader, suffix, node):        # !lambda, !secret, !include usw. bleiben als Text stehen
    if isinstance(node, yaml.ScalarNode):
        return '!' + suffix + ' ' + str(loader.construct_scalar(node))
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node)
    return loader.construct_mapping(node)


Loader.add_multi_constructor('!', tag)


def main(out):
    meta = {}
    for p in PAKETE:
        f = ROOT / 'packages' / f'eqiva-smart-lock-{p}.yaml'
        d = yaml.load(f.read_text(encoding='utf-8'), Loader=Loader)
        subs = (d.get('substitutions') or {}) if isinstance(d, dict) else {}
        for dom in DOMAINS:
            for it in (d.get(dom) or []) if isinstance(d, dict) else []:
                if not isinstance(it, dict) or 'name' not in it:
                    continue
                name = str(it['name'])
                for k, v in subs.items():
                    name = name.replace('${' + k + '}', str(v))
                if '${' in name or name.startswith('!'):
                    print('übersprungen (Platzhalter):', dom, name, file=sys.stderr)
                    continue
                e = {}
                if dom == 'select':
                    e['o'] = [str(x) for x in it.get('options', [])]
                    if 'initial_option' in it:
                        e['v'] = str(it['initial_option'])
                elif dom == 'number':
                    e['min'] = it.get('min_value'); e['max'] = it.get('max_value'); e['step'] = it.get('step', 1)
                    if it.get('unit_of_measurement'):
                        e['uom'] = it['unit_of_measurement']
                    if 'initial_value' in it:
                        e['v'] = it['initial_value']
                elif dom == 'switch':
                    rm = str(it.get('restore_mode', ''))
                    e['v'] = 'ON' if 'ALWAYS_ON' in rm or 'DEFAULT_ON' in rm else 'OFF'
                elif dom == 'text':
                    if 'initial_value' in it:
                        e['v'] = str(it['initial_value'])
                    e['mode'] = str(it.get('mode', 'text')).lower()
                meta[f'{dom}/{name}'] = e
    pathlib.Path(out).write_text('window.EQA_META = ' + json.dumps(meta, ensure_ascii=False, indent=1) + ';\n', encoding='utf-8')
    print(len(meta), 'Entitäten ->', out)


main(sys.argv[1] if len(sys.argv) > 1 else 'demo-meta.js')
