"""The task list Claude keeps for the reader of a chat: one tool, served to Claude Code over MCP.

Claude Code offers newer models no task list of its own, so a chat started here had none to show.
The tool only acknowledges: the chat draws the list from the calls in the transcript (steps.py).
Run as a script this file is the MCP server; Claude Code starts it with each local chat.
"""
import json
import sys

SERVER = 'library_code'
TOOL = f'mcp__{SERVER}__update_plan'
GUIDE = '''Keep the task list the user sees under this chat; it is how they follow your work.
Use it for every request that edits files or takes more than one command, not for a plain answer or one quick command.
- First: in the same message as your first tool call, send the whole plan as items, in order: up to about 7 short imperative steps, the one you are starting "in_progress", the rest "pending".
- Next step: {"advance": true} in the same message as the call that begins it. It completes the current step and starts the next.
- Out of order: {"done": [2], "start": 4}, counting from 1.
- When the plan changes, or the user asks for something new, send items again. When they only tell you to go on, advance as before.
Never spend a message on this tool alone, and do not repeat the plan in your text.'''
SCHEMA = {'type': 'object', 'properties': {
    'items': {'type': 'array', 'minItems': 1, 'maxItems': 12, 'description': 'The whole plan, in order. Replaces the list.', 'items': {
        'type': 'object', 'required': ['content', 'status'], 'properties': {
            'content': {'type': 'string'}, 'status': {'type': 'string', 'enum': ['pending', 'in_progress', 'completed']}}}},
    'advance': {'type': 'boolean', 'description': 'Complete the current step and start the next one.'},
    'done': {'type': 'array', 'items': {'type': 'integer'}, 'description': 'Numbers of finished steps, from 1.'},
    'start': {'type': 'integer', 'description': 'Number of the step to start, from 1.'}}}


def launch_args():
    """Claude Code arguments that add the tool, always loaded and allowed without asking."""
    server = {'command': sys.executable, 'args': [__file__], 'alwaysLoad': True}
    return ['--mcp-config=' + json.dumps({'mcpServers': {SERVER: server}}), '--allowedTools=' + TOOL]


def call(arguments):
    """(text, is_error) for one use of the tool."""
    items = arguments.get('items')
    if items is not None:
        if not isinstance(items, list) or not items or not all(
                isinstance(i, dict) and isinstance(i.get('content'), str) and i['content'].strip() for i in items):
            return 'items must be a list of {"content", "status"} with at least one step.', True
        return f'Plan shown ({len(items)} {"step" if len(items) == 1 else "steps"}).', False
    if not (arguments.get('advance') or arguments.get('done') or arguments.get('start')):
        return 'Send items, advance, or done and start.', True
    return 'Plan updated.', False


def answer(request):
    method, params = request.get('method'), request.get('params') or {}
    if method == 'initialize':
        return {'protocolVersion': params.get('protocolVersion') or '2025-06-18', 'capabilities': {'tools': {}},
                'serverInfo': {'name': SERVER, 'version': '1'},
                'instructions': 'The user follows your work on the task list that update_plan keeps under this chat. Its description says when and how.'}
    if method == 'ping':
        return {}
    if method == 'tools/list':
        return {'tools': [{'name': 'update_plan', 'title': 'Update plan', 'description': GUIDE, 'inputSchema': SCHEMA,
                           'annotations': {'readOnlyHint': True, 'openWorldHint': False}}]}
    if method == 'tools/call' and params.get('name') == 'update_plan':
        text, failed = call(params.get('arguments') or {})
        return {'content': [{'type': 'text', 'text': text}], 'isError': failed}
    return None


def main():
    for line in sys.stdin:
        try:
            request = json.loads(line)
        except ValueError:
            continue
        if not isinstance(request, dict) or 'id' not in request:
            continue  # A notification needs no answer.
        result = answer(request)
        reply = {'result': result} if result is not None else {'error': {'code': -32601, 'message': 'Unknown method'}}
        print(json.dumps({'jsonrpc': '2.0', 'id': request['id'], **reply}), flush=True)


if __name__ == '__main__':
    main()
