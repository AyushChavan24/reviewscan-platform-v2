"""A tiny fake SMTP server for tests: records every accepted message to a JSONL file.
Supports EHLO, AUTH PLAIN/LOGIN, MAIL, RCPT, DATA, QUIT, RSET, NOOP.
Behaviour can be switched with a control file: {"mode": "ok" | "auth_fail" | "tempfail" | "reject_rcpt"}.
"""
import asyncio, base64, json, sys, time
from pathlib import Path

OUT = Path(sys.argv[2])
CONTROL = OUT.with_suffix(".control.json")


def mode():
    try:
        return json.loads(CONTROL.read_text()).get("mode", "ok")
    except Exception:
        return "ok"


async def handle(reader, writer):
    def send(line):
        writer.write((line + "\r\n").encode())

    send("220 fake.smtp.test ESMTP ready")
    await writer.drain()
    mail = {"from": None, "to": [], "auth": None}
    while True:
        raw = await reader.readline()
        if not raw:
            break
        line = raw.decode(errors="replace").rstrip("\r\n")
        cmd = line.upper()
        m = mode()
        if cmd.startswith("EHLO") or cmd.startswith("HELO"):
            send("250-fake.smtp.test"); send("250-AUTH PLAIN LOGIN"); send("250 8BITMIME")
        elif cmd.startswith("AUTH PLAIN"):
            creds = base64.b64decode(line.split(" ", 2)[2]).split(b"\0")
            mail["auth"] = creds[1].decode()
            send("535 5.7.8 Username and Password not accepted" if m == "auth_fail" else "235 2.7.0 Accepted")
        elif cmd.startswith("MAIL FROM"):
            mail["from"] = line.split(":", 1)[1].strip("<> ")
            send("451 4.3.0 Try again later" if m == "tempfail" else "250 OK")
        elif cmd.startswith("RCPT TO"):
            mail["to"].append(line.split(":", 1)[1].strip("<> "))
            send("550 5.1.1 No such user" if m == "reject_rcpt" else "250 OK")
        elif cmd == "DATA":
            send("354 End data with <CR><LF>.<CR><LF>")
            await writer.drain()
            data = []
            while True:
                l = (await reader.readline()).decode(errors="replace")
                if l in (".\r\n", ".\n"):
                    break
                data.append(l[1:] if l.startswith("..") else l)
            with OUT.open("a", encoding="utf-8") as f:
                f.write(json.dumps({**mail, "data": "".join(data), "at": time.time()}) + "\n")
            send("250 OK queued")
        elif cmd == "QUIT":
            send("221 Bye"); await writer.drain(); break
        else:
            send("250 OK")
        await writer.drain()
    writer.close()


async def main():
    server = await asyncio.start_server(handle, "127.0.0.1", int(sys.argv[1]))
    print("ready", flush=True)
    async with server:
        await server.serve_forever()

asyncio.run(main())
