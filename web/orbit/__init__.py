"""Orbit Hub web services.

web.py boots the HTTP server and monitoring worker. server.Web dispatches
requests to Accounts, PushRoutes and ControlRoutes. Background readers and
request handlers share the same auth, runtime, health and history modules.

pages.page_template expands scripts/ and styles/ in the order declared by
home.html and login.html before per-request values are substituted. The
fragments share a classic script scope. Keep dependencies in template order.
"""
