/**
 * 生成 THIRD_PARTY_NOTICES.md（`npm run gen:notices`）。
 * 使用 Tauri 的渲染产物、Cargo 依赖图、打包引擎及按需组件。
 * 平台运行时及游戏 Hook 根据发布目录和配置收集。
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import process from 'node:process'

const ROOT = resolve(import.meta.dirname, '..')
const SITE_PACKAGES = resolve(process.env.NOLA_NOTICES_SITE_PACKAGES ?? join(ROOT, '.venv', 'Lib', 'site-packages'))
const PYINSTALLER_SITE_PACKAGES = resolve(process.env.NOLA_NOTICES_PYINSTALLER_SITE_PACKAGES ?? SITE_PACKAGES)
const OUTPUT = join(ROOT, 'THIRD_PARTY_NOTICES.md')
const JS_SNAPSHOT = join(ROOT, 'scripts', 'third-party-js-notices.json')

/**
 * `--check` reports whether the committed file still matches the dependencies and exits
 * non-zero when it does not, without touching it. The notice travels into the app through a
 * `?raw` import, so a stale file ships stale attribution rather than failing the build.
 */
const CHECK_RENDERER = process.argv.includes('--check-renderer')
const CHECK_ONLY = process.argv.includes('--check') || CHECK_RENDERER

/** 收集过程中的异常，全部打印到 stderr 而不是静默丢弃 —— 漏报一条许可证是分发事故。 */
const unresolved = []
const manifestFallbacks = []
const embeddedTexts = []
const excluded = []

function report(kind, subject, detail) {
  if (kind === 'unresolved') unresolved.push(`${subject} —— ${detail}`)
  else if (kind === 'manifest') manifestFallbacks.push(`${subject} —— ${detail}`)
  else if (kind === 'embedded') embeddedTexts.push(`${subject} —— ${detail}`)
  else excluded.push(`${subject} —— ${detail}`)
}

function readText(path) {
  try {
    // 许可证正文一律按 LF 输出：源文件里 CRLF 与 LF 混杂（Pillow 系老包用 CRLF，
    // MarkupSafe 只在首行用 CRLF），原样透传会让同一份内容在不同机器上产生不同字节。
    // 归一化行尾符与行末空格，不动任何折行与措辞。
    return readFileSync(path, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/[\t ]+$/gm, '')
  } catch {
    return null
  }
}

function exists(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** 按后缀优先级取目录下的许可证文件；同一优先级内按文件名排序以保证幂等。 */
function findLicenseFile(directory, patterns) {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return null
  }
  const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
  for (const pattern of patterns) {
    const matches = files.filter((name) => pattern(name)).sort()
    if (matches.length > 0) {
      return { name: matches[0], path: join(directory, matches[0]), siblings: matches }
    }
  }
  return null
}

const isLicenseName = (name) => /^(LICEN[CS]E|COPYING|NOTICE)/i.test(name)

// ---------------------------------------------------------------------------
// 内嵌常量：分发物里没有独立许可证文件、但确实随包分发的组件正文。
// 每段文本都注明了出处 URL 与对应版本，正文逐字照抄自该出处。
// ---------------------------------------------------------------------------

const LLAMA_CPP_LICENSE = "MIT License\n\nCopyright (c) 2023-2026 The ggml authors\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE."

const CPYTHON_ENGINE_DIR = resolve(process.env.NOLA_NOTICES_ENGINE ?? join(ROOT, 'artifacts', 'tauri-base', 'engine', 'dist', 'NolaPythonEngine'))
const PYTHON = join(CPYTHON_ENGINE_DIR, process.platform === 'win32' ? 'python.exe' : 'bin/python3')

// https://raw.githubusercontent.com/pyinstaller/pyinstaller/v6.21.0/COPYING.txt
// 浏览器宿主由 `PyInstaller --onefile` 打包（scripts/build-browser-host.ps1），
// bootloader（GPL-2.0-or-later WITH Bootloader-exception）与 run-time hooks（Apache-2.0）随 EXE 分发。
// 整份 COPYING.txt 原样内嵌：Bootloader Exception 正是 bootloader 能与 GPL-3.0 主程序合法共分的依据，
// 末尾的 MIT 段覆盖 isolated submodule，它不进入 EXE，保留仅为与上游文件保持一致。
const PYINSTALLER_LICENSE = `================================
 The PyInstaller licensing terms
================================
 

Copyright (c) 2010-2023, PyInstaller Development Team
Copyright (c) 2005-2009, Giovanni Bajo
Based on previous work under copyright (c) 2002 McMillan Enterprises, Inc.


PyInstaller is licensed under the terms of the GNU General Public License
as published by the Free Software Foundation; either version 2 of the License,
or (at your option) any later version.


Bootloader Exception
--------------------

In addition to the permissions in the GNU General Public License, the
authors give you unlimited permission to link or embed compiled bootloader
and related files into combinations with other programs, and to distribute
those combinations without any restriction coming from the use of those
files. (The General Public License restrictions do apply in other respects;
for example, they cover modification of the files, and distribution when
not linked into a combined executable.)
 
 
Bootloader and Related Files
----------------------------

Bootloader and related files are files which are embedded within the
final executable. This includes files in directories:

./bootloader/
./PyInstaller/loader


Run-time Hooks
----------------------------

Run-time Hooks are a different kind of files embedded within the final
executable. To ease moving them into a separate repository, or into the
respective project, these files are now licensed under the Apache License,
Version 2.0.

Run-time Hooks are in the directory
./PyInstaller/hooks/rthooks


The PyInstaller.isolated submodule
----------------------------------

By request, the PyInstaller.isolated submodule and its corresponding tests are
additionally licensed with the MIT license so that it may be reused outside of
PyInstaller under GPL 2.0 or MIT terms and conditions -- whichever is the most
suitable to the recipient downstream project. Affected files/directories are:

./PyInstaller/isolated/
./tests/unit/test_isolation.py


About the PyInstaller Development Team
--------------------------------------

The PyInstaller Development Team is the set of contributors
to the PyInstaller project. A full list with details is kept
in the documentation directory, in the file
\`\`doc/CREDITS.rst\`\`.

The core team that coordinates development on GitHub can be found here:
https://github.com/pyinstaller/pyinstaller.  As of 2021, it consists of:

* Hartmut Goebel
* Jasper Harrison
* Bryan Jones
* Brenainn Woodsend
* Rok Mandeljc

Our Copyright Policy
--------------------

PyInstaller uses a shared copyright model. Each contributor maintains copyright
over their contributions to PyInstaller. But, it is important to note that these
contributions are typically only changes to the repositories. Thus,
the PyInstaller source code, in its entirety is not the copyright of any single
person or institution.  Instead, it is the collective copyright of the entire
PyInstaller Development Team.  If individual contributors want to maintain
a record of what changes/contributions they have specific copyright on, they
should indicate their copyright in the commit message of the change, when they
commit the change to the PyInstaller repository.

With this in mind, the following banner should be used in any source code file
to indicate the copyright and license terms:


#-----------------------------------------------------------------------------
# Copyright (c) 2005-2023, PyInstaller Development Team.
#
# Distributed under the terms of the GNU General Public License (version 2
# or later) with exception for distributing the bootloader.
#
# The full license is in the file COPYING.txt, distributed with this software.
#
# SPDX-License-Identifier: (GPL-2.0-or-later WITH Bootloader-exception)
#-----------------------------------------------------------------------------


For run-time hooks, the following banner should be used:

#-----------------------------------------------------------------------------
# Copyright (c) 2005-2023, PyInstaller Development Team.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
#
# The full license is in the file COPYING.txt, distributed with this software.
#
# SPDX-License-Identifier: Apache-2.0
#-----------------------------------------------------------------------------


================================
GNU General Public License
================================

https://gnu.org/licenses/gpl-2.0.html


		    GNU GENERAL PUBLIC LICENSE
		       Version 2, June 1991

 Copyright (C) 1989, 1991 Free Software Foundation, Inc.
 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.

			    Preamble

  The licenses for most software are designed to take away your
freedom to share and change it.  By contrast, the GNU General Public
License is intended to guarantee your freedom to share and change free
software--to make sure the software is free for all its users.  This
General Public License applies to most of the Free Software
Foundation's software and to any other program whose authors commit to
using it.  (Some other Free Software Foundation software is covered by
the GNU Library General Public License instead.)  You can apply it to
your programs, too.

  When we speak of free software, we are referring to freedom, not
price.  Our General Public Licenses are designed to make sure that you
have the freedom to distribute copies of free software (and charge for
this service if you wish), that you receive source code or can get it
if you want it, that you can change the software or use pieces of it
in new free programs; and that you know you can do these things.

  To protect your rights, we need to make restrictions that forbid
anyone to deny you these rights or to ask you to surrender the rights.
These restrictions translate to certain responsibilities for you if you
distribute copies of the software, or if you modify it.

  For example, if you distribute copies of such a program, whether
gratis or for a fee, you must give the recipients all the rights that
you have.  You must make sure that they, too, receive or can get the
source code.  And you must show them these terms so they know their
rights.

  We protect your rights with two steps: (1) copyright the software, and
(2) offer you this license which gives you legal permission to copy,
distribute and/or modify the software.

  Also, for each author's protection and ours, we want to make certain
that everyone understands that there is no warranty for this free
software.  If the software is modified by someone else and passed on, we
want its recipients to know that what they have is not the original, so
that any problems introduced by others will not reflect on the original
authors' reputations.

  Finally, any free program is threatened constantly by software
patents.  We wish to avoid the danger that redistributors of a free
program will individually obtain patent licenses, in effect making the
program proprietary.  To prevent this, we have made it clear that any
patent must be licensed for everyone's free use or not licensed at all.

  The precise terms and conditions for copying, distribution and
modification follow.

		    GNU GENERAL PUBLIC LICENSE
   TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION

  0. This License applies to any program or other work which contains
a notice placed by the copyright holder saying it may be distributed
under the terms of this General Public License.  The "Program", below,
refers to any such program or work, and a "work based on the Program"
means either the Program or any derivative work under copyright law:
that is to say, a work containing the Program or a portion of it,
either verbatim or with modifications and/or translated into another
language.  (Hereinafter, translation is included without limitation in
the term "modification".)  Each licensee is addressed as "you".

Activities other than copying, distribution and modification are not
covered by this License; they are outside its scope.  The act of
running the Program is not restricted, and the output from the Program
is covered only if its contents constitute a work based on the
Program (independent of having been made by running the Program).
Whether that is true depends on what the Program does.

  1. You may copy and distribute verbatim copies of the Program's
source code as you receive it, in any medium, provided that you
conspicuously and appropriately publish on each copy an appropriate
copyright notice and disclaimer of warranty; keep intact all the
notices that refer to this License and to the absence of any warranty;
and give any other recipients of the Program a copy of this License
along with the Program.

You may charge a fee for the physical act of transferring a copy, and
you may at your option offer warranty protection in exchange for a fee.

  2. You may modify your copy or copies of the Program or any portion
of it, thus forming a work based on the Program, and copy and
distribute such modifications or work under the terms of Section 1
above, provided that you also meet all of these conditions:

    a) You must cause the modified files to carry prominent notices
    stating that you changed the files and the date of any change.

    b) You must cause any work that you distribute or publish, that in
    whole or in part contains or is derived from the Program or any
    part thereof, to be licensed as a whole at no charge to all third
    parties under the terms of this License.

    c) If the modified program normally reads commands interactively
    when run, you must cause it, when started running for such
    interactive use in the most ordinary way, to print or display an
    announcement including an appropriate copyright notice and a
    notice that there is no warranty (or else, saying that you provide
    a warranty) and that users may redistribute the program under
    these conditions, and telling the user how to view a copy of this
    License.  (Exception: if the Program itself is interactive but
    does not normally print such an announcement, your work based on
    the Program is not required to print an announcement.)

These requirements apply to the modified work as a whole.  If
identifiable sections of that work are not derived from the Program,
and can be reasonably considered independent and separate works in
themselves, then this License, and its terms, do not apply to those
sections when you distribute them as separate works.  But when you
distribute the same sections as part of a whole which is a work based
on the Program, the distribution of the whole must be on the terms of
this License, whose permissions for other licensees extend to the
entire whole, and thus to each and every part regardless of who wrote it.

Thus, it is not the intent of this section to claim rights or contest
your rights to work written entirely by you; rather, the intent is to
exercise the right to control the distribution of derivative or
collective works based on the Program.

In addition, mere aggregation of another work not based on the Program
with the Program (or with a work based on the Program) on a volume of
a storage or distribution medium does not bring the other work under
the scope of this License.

  3. You may copy and distribute the Program (or a work based on it,
under Section 2) in object code or executable form under the terms of
Sections 1 and 2 above provided that you also do one of the following:

    a) Accompany it with the complete corresponding machine-readable
    source code, which must be distributed under the terms of Sections
    1 and 2 above on a medium customarily used for software interchange; or,

    b) Accompany it with a written offer, valid for at least three
    years, to give any third party, for a charge no more than your
    cost of physically performing source distribution, a complete
    machine-readable copy of the corresponding source code, to be
    distributed under the terms of Sections 1 and 2 above on a medium
    customarily used for software interchange; or,

    c) Accompany it with the information you received as to the offer
    to distribute corresponding source code.  (This alternative is
    allowed only for noncommercial distribution and only if you
    received the program in object code or executable form with such
    an offer, in accord with Subsection b above.)

The source code for a work means the preferred form of the work for
making modifications to it.  For an executable work, complete source
code means all the source code for all modules it contains, plus any
associated interface definition files, plus the scripts used to
control compilation and installation of the executable.  However, as a
special exception, the source code distributed need not include
anything that is normally distributed (in either source or binary
form) with the major components (compiler, kernel, and so on) of the
operating system on which the executable runs, unless that component
itself accompanies the executable.

If distribution of executable or object code is made by offering
access to copy from a designated place, then offering equivalent
access to copy the source code from the same place counts as
distribution of the source code, even though third parties are not
compelled to copy the source along with the object code.

  4. You may not copy, modify, sublicense, or distribute the Program
except as expressly provided under this License.  Any attempt
otherwise to copy, modify, sublicense or distribute the Program is
void, and will automatically terminate your rights under this License.
However, parties who have received copies, or rights, from you under
this License will not have their licenses terminated so long as such
parties remain in full compliance.

  5. You are not required to accept this License, since you have not
signed it.  However, nothing else grants you permission to modify or
distribute the Program or its derivative works.  These actions are
prohibited by law if you do not accept this License.  Therefore, by
modifying or distributing the Program (or any work based on the
Program), you indicate your acceptance of this License to do so, and
all its terms and conditions for copying, distributing or modifying
the Program or works based on it.

  6. Each time you redistribute the Program (or any work based on the
Program), the recipient automatically receives a license from the
original licensor to copy, distribute or modify the Program subject to
these terms and conditions.  You may not impose any further
restrictions on the recipients' exercise of the rights granted herein.
You are not responsible for enforcing compliance by third parties to
this License.

  7. If, as a consequence of a court judgment or allegation of patent
infringement or for any other reason (not limited to patent issues),
conditions are imposed on you (whether by court order, agreement or
otherwise) that contradict the conditions of this License, they do not
excuse you from the conditions of this License.  If you cannot
distribute so as to satisfy simultaneously your obligations under this
License and any other pertinent obligations, then as a consequence you
may not distribute the Program at all.  For example, if a patent
license would not permit royalty-free redistribution of the Program by
all those who receive copies directly or indirectly through you, then
the only way you could satisfy both it and this License would be to
refrain entirely from distribution of the Program.

If any portion of this section is held invalid or unenforceable under
any particular circumstance, the balance of the section is intended to
apply and the section as a whole is intended to apply in other
circumstances.

It is not the purpose of this section to induce you to infringe any
patents or other property right claims or to contest validity of any
such claims; this section has the sole purpose of protecting the
integrity of the free software distribution system, which is
implemented by public license practices.  Many people have made
generous contributions to the wide range of software distributed
through that system in reliance on consistent application of that
system; it is up to the author/donor to decide if he or she is willing
to distribute software through any other system and a licensee cannot
impose that choice.

This section is intended to make thoroughly clear what is believed to
be a consequence of the rest of this License.

  8. If the distribution and/or use of the Program is restricted in
certain countries either by patents or by copyrighted interfaces, the
original copyright holder who places the Program under this License
may add an explicit geographical distribution limitation excluding
those countries, so that distribution is permitted only in or among
countries not thus excluded.  In such case, this License incorporates
the limitation as if written in the body of this License.

  9. The Free Software Foundation may publish revised and/or new versions
of the General Public License from time to time.  Such new versions will
be similar in spirit to the present version, but may differ in detail to
address new problems or concerns.

Each version is given a distinguishing version number.  If the Program
specifies a version number of this License which applies to it and "any
later version", you have the option of following the terms and conditions
either of that version or of any later version published by the Free
Software Foundation.  If the Program does not specify a version number of
this License, you may choose any version ever published by the Free Software
Foundation.

  10. If you wish to incorporate parts of the Program into other free
programs whose distribution conditions are different, write to the author
to ask for permission.  For software which is copyrighted by the Free
Software Foundation, write to the Free Software Foundation; we sometimes
make exceptions for this.  Our decision will be guided by the two goals
of preserving the free status of all derivatives of our free software and
of promoting the sharing and reuse of software generally.

			    NO WARRANTY

  11. BECAUSE THE PROGRAM IS LICENSED FREE OF CHARGE, THERE IS NO WARRANTY
FOR THE PROGRAM, TO THE EXTENT PERMITTED BY APPLICABLE LAW.  EXCEPT WHEN
OTHERWISE STATED IN WRITING THE COPYRIGHT HOLDERS AND/OR OTHER PARTIES
PROVIDE THE PROGRAM "AS IS" WITHOUT WARRANTY OF ANY KIND, EITHER EXPRESSED
OR IMPLIED, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE.  THE ENTIRE RISK AS
TO THE QUALITY AND PERFORMANCE OF THE PROGRAM IS WITH YOU.  SHOULD THE
PROGRAM PROVE DEFECTIVE, YOU ASSUME THE COST OF ALL NECESSARY SERVICING,
REPAIR OR CORRECTION.

  12. IN NO EVENT UNLESS REQUIRED BY APPLICABLE LAW OR AGREED TO IN WRITING
WILL ANY COPYRIGHT HOLDER, OR ANY OTHER PARTY WHO MAY MODIFY AND/OR
REDISTRIBUTE THE PROGRAM AS PERMITTED ABOVE, BE LIABLE TO YOU FOR DAMAGES,
INCLUDING ANY GENERAL, SPECIAL, INCIDENTAL OR CONSEQUENTIAL DAMAGES ARISING
OUT OF THE USE OR INABILITY TO USE THE PROGRAM (INCLUDING BUT NOT LIMITED
TO LOSS OF DATA OR DATA BEING RENDERED INACCURATE OR LOSSES SUSTAINED BY
YOU OR THIRD PARTIES OR A FAILURE OF THE PROGRAM TO OPERATE WITH ANY OTHER
PROGRAMS), EVEN IF SUCH HOLDER OR OTHER PARTY HAS BEEN ADVISED OF THE
POSSIBILITY OF SUCH DAMAGES.

		     END OF TERMS AND CONDITIONS

================================
Apache License 2.0
================================

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.

===========
MIT License
===========

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

const APACHE_2_0 = `Apache License
Version 2.0, January 2004
http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1. Definitions.

"License" shall mean the terms and conditions for use, reproduction,
and distribution as defined by Sections 1 through 9 of this document.

"Licensor" shall mean the copyright owner or entity authorized by
the copyright owner that is granting the License.

"Legal Entity" shall mean the union of the acting entity and all
other entities that control, are controlled by, or are under common
control with that entity. For the purposes of this definition,
"control" means (i) the power, direct or indirect, to cause the
direction or management of such entity, whether by contract or
otherwise, or (ii) ownership of fifty percent (50%) or more of the
outstanding shares, or (iii) beneficial ownership of such entity.

"You" (or "Your") shall mean an individual or Legal Entity
exercising permissions granted by this License.

"Source" form shall mean the preferred form for making modifications,
including but not limited to software source code, documentation
source, and configuration files.

"Object" form shall mean any form resulting from mechanical
transformation or translation of a Source form, including but
not limited to compiled object code, generated documentation,
and conversions to other media types.

"Work" shall mean the work of authorship, whether in Source or
Object form, made available under the License, as indicated by a
copyright notice that is included in or attached to the work
(an example is provided in the Appendix below).

"Derivative Works" shall mean any work, whether in Source or Object
form, that is based on (or derived from) the Work and for which the
editorial revisions, annotations, elaborations, or other modifications
represent, as a whole, an original work of authorship. For the purposes
of this License, Derivative Works shall not include works that remain
separable from, or merely link (or bind by name) to the interfaces of,
the Work and Derivative Works thereof.

"Contribution" shall mean any work of authorship, including
the original version of the Work and any modifications or additions
to that Work or Derivative Works thereof, that is intentionally
submitted to Licensor for inclusion in the Work by the copyright owner
or by an individual or Legal Entity authorized to submit on behalf of
the copyright owner. For the purposes of this definition, "submitted"
means any form of electronic, verbal, or written communication sent
to the Licensor or its representatives, including but not limited to
communication on electronic mailing lists, source code control systems,
and issue tracking systems that are managed by, or on behalf of, the
Licensor for the purpose of discussing and improving the Work, but
excluding communication that is conspicuously marked or otherwise
designated in writing by the copyright owner as "Not a Contribution."

"Contributor" shall mean Licensor and any individual or Legal Entity
on behalf of whom a Contribution has been received by Licensor and
subsequently incorporated within the Work.

2. Grant of Copyright License. Subject to the terms and conditions of
this License, each Contributor hereby grants to You a perpetual,
worldwide, non-exclusive, no-charge, royalty-free, irrevocable
copyright license to reproduce, prepare Derivative Works of,
publicly display, publicly perform, sublicense, and distribute the
Work and such Derivative Works in Source or Object form.

3. Grant of Patent License. Subject to the terms and conditions of
this License, each Contributor hereby grants to You a perpetual,
worldwide, non-exclusive, no-charge, royalty-free, irrevocable
(except as stated in this section) patent license to make, have made,
use, offer to sell, sell, import, and otherwise transfer the Work,
where such license applies only to those patent claims licensable
by such Contributor that are necessarily infringed by their
Contribution(s) alone or by combination of their Contribution(s)
with the Work to which such Contribution(s) was submitted. If You
institute patent litigation against any entity (including a
cross-claim or counterclaim in a lawsuit) alleging that the Work
or a Contribution incorporated within the Work constitutes direct
or contributory patent infringement, then any patent licenses
granted to You under this License for that Work shall terminate
as of the date such litigation is filed.

4. Redistribution. You may reproduce and distribute copies of the
Work or Derivative Works thereof in any medium, with or without
modifications, and in Source or Object form, provided that You
meet the following conditions:

(a) You must give any other recipients of the Work or
Derivative Works a copy of this License; and

(b) You must cause any modified files to carry prominent notices
stating that You changed the files; and

(c) You must retain, in the Source form of any Derivative Works
that You distribute, all copyright, patent, trademark, and
attribution notices from the Source form of the Work,
excluding those notices that do not pertain to any part of
the Derivative Works; and

(d) If the Work includes a "NOTICE" text file as part of its
distribution, then any Derivative Works that You distribute must
include a readable copy of the attribution notices contained
within such NOTICE file, excluding those notices that do not
pertain to any part of the Derivative Works, in at least one
of the following places: within a NOTICE text file distributed
as part of the Derivative Works; within the Source form or
documentation, if provided along with the Derivative Works; or,
within a display generated by the Derivative Works, if and
wherever such third-party notices normally appear. The contents
of the NOTICE file are for informational purposes only and
do not modify the License. You may add Your own attribution
notices within Derivative Works that You distribute, alongside
or as an addendum to the NOTICE text from the Work, provided
that such additional attribution notices cannot be construed
as modifying the License.

You may add Your own copyright statement to Your modifications and
may provide additional or different license terms and conditions
for use, reproduction, or distribution of Your modifications, or
for any such Derivative Works as a whole, provided Your use,
reproduction, and distribution of the Work otherwise complies with
the conditions stated in this License.

5. Submission of Contributions. Unless You explicitly state otherwise,
any Contribution intentionally submitted for inclusion in the Work
by You to the Licensor shall be under the terms and conditions of
this License, without any additional terms or conditions.
Notwithstanding the above, nothing herein shall supersede or modify
the terms of any separate license agreement you may have executed
with Licensor regarding such Contributions.

6. Trademarks. This License does not grant permission to use the trade
names, trademarks, service marks, or product names of the Licensor,
except as required for reasonable and customary use in describing the
origin of the Work and reproducing the content of the NOTICE file.

7. Disclaimer of Warranty. Unless required by applicable law or
agreed to in writing, Licensor provides the Work (and each
Contributor provides its Contributions) on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
implied, including, without limitation, any warranties or conditions
of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
PARTICULAR PURPOSE. You are solely responsible for determining the
appropriateness of using or redistributing the Work and assume any
risks associated with Your exercise of permissions under this License.

8. Limitation of Liability. In no event and under no legal theory,
whether in tort (including negligence), contract, or otherwise,
unless required by applicable law (such as deliberate and grossly
negligent acts) or agreed to in writing, shall any Contributor be
liable to You for damages, including any direct, indirect, special,
incidental, or consequential damages of any character arising as a
result of this License or out of the use or inability to use the
Work (including but not limited to damages for loss of goodwill,
work stoppage, computer failure or malfunction, or any and all
other commercial damages or losses), even if such Contributor
has been advised of the possibility of such damages.

9. Accepting Warranty or Additional Liability. While redistributing
the Work or Derivative Works thereof, You may choose to offer,
and charge a fee for, acceptance of support, warranty, indemnity,
or other liability obligations and/or rights consistent with this
License. However, in accepting such obligations, You may act only
on Your own behalf and on Your sole responsibility, not on behalf
of any other Contributor, and only if You agree to indemnify,
defend, and hold each Contributor harmless for any liability
incurred by, or claims asserted against, such Contributor by reason
of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

To apply the Apache License to your work, attach the following
boilerplate notice, with the fields enclosed by brackets "[]"
replaced with your own identifying information. (Don't include
the brackets!)  The text should be enclosed in the appropriate
comment syntax for the file format. We also recommend that a
file or class name and description of purpose be included on the
same "printed page" as the copyright notice for easier
identification within third-party archives.

Copyright [yyyy] [name of copyright owner]

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.`

/**
 * METADATA 的 Name → 许可证正文。collectPythonTree 在包内找不到任何许可证文件时先查这里，
 * 再退化到 License 字段的标识符。
 */
const UPSTREAM_LICENSES = new Map([
  ['espeakng-loader', {
    url: 'https://raw.githubusercontent.com/thewh1teagle/espeakng-loader/main/LICENSE',
    text: "MIT License\n\nCopyright (c) 2025 thewh1teagle\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.",
  }],
  ['loguru', {
    url: 'https://raw.githubusercontent.com/Delgan/loguru/0.7.3/LICENSE',
    text: `MIT License

Copyright (c) 2017

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
  }],
  ['sentencepiece', {
    url: 'https://raw.githubusercontent.com/google/sentencepiece/master/LICENSE',
    text: APACHE_2_0,
  }],
  ['tokenizers', {
    url: 'https://raw.githubusercontent.com/huggingface/tokenizers/main/LICENSE',
    text: APACHE_2_0,
  }],

])


// ---------------------------------------------------------------------------
// 树 1：渲染进程 JS
// ---------------------------------------------------------------------------

/**
 * License headers are centred with leading spaces — Apache-2.0 indents its title by 33
 * columns — which reads as a ragged left edge once the notice is shown in the settings
 * dialog. Dropping the leading whitespace of every line leaves the terms unchanged and the
 * column flush left.
 */
const alignLeft = (text) => text.replace(/^[ \t]+/gm, '')

const entries = new Map()

function addEntry(name, version, licenseText, origin) {
  const key = `${name}\0${version}`
  const existing = entries.get(key)
  if (existing) {
    // 同一「包名 + 版本」只出现一次；重复到达时保留先到的那份正文。
    existing.merged.push(origin)
    return
  }
  entries.set(key, { name, version, licenseText: alignLeft(licenseText), origin, merged: [] })
}

async function collectRendererTree() {
  const { build } = await import('vite')
  const directories = new Set()
  await build({
    configFile: join(ROOT, 'vite.tauri.config.ts'),
    root: join(ROOT, 'src', 'renderer'),
    logLevel: 'error',
    build: { write: false },
    plugins: [{
      name: 'collect-notice-modules',
      generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          for (const [id, info] of Object.entries(chunk.modules)) {
            if (!info.renderedLength) continue
            const cleanId = id.split('?')[0].replaceAll('\0', '').replaceAll('\\', '/')
            const marker = '/node_modules/'
            const index = cleanId.lastIndexOf(marker)
            if (index < 0) continue
            const parts = cleanId.slice(index + marker.length).split('/')
            const name = parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
            directories.add(`${cleanId.slice(0, index + marker.length)}${name}`)
          }
        }
      },
    }],
  })
  for (const directory of directories) {
    const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    addNodePackage(pkg.name, pkg.version, directory)
  }
}

function addNodePackage(name, version, directory) {
  if (entries.has(`${name}\0${version}`)) return
  const found = findLicenseFile(directory, [
    (file) => file === 'LICENSE',
    (file) => file === 'LICENSE.md',
    (file) => file === 'LICENSE.txt',
    (file) => /^LICEN[CS]E/i.test(file),
    (file) => /^COPYING/i.test(file),
  ])
  let licenseText = found ? readText(found.path) : null
  // Expo ships the font license separately from the package's MIT license.
  if (name.startsWith('@expo-google-fonts/')) {
    const fontLicense = readText(join(directory, 'LICENSE_FONT'))
    if (!fontLicense) report('unresolved', name, 'Missing LICENSE_FONT')
    else if (licenseText) licenseText = licenseText.trimEnd() + '\n\n' + fontLicense
  }
  if (licenseText === null && (name === '@editorcn/editor' || name === '@editorcn/block-editor')) {
    // The editorcn npm bundles omit the license included by the upstream repository.
    licenseText = readText(join(ROOT, 'src', 'renderer', 'features', 'feedback', 'editorcn', 'LICENSE'))
  }
  if (licenseText === null) {
    const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    licenseText = pkg.license ?? null
    report('manifest', name, `未找到许可证文件，使用 package.json 的 license 字段 "${licenseText ?? '(缺失)'}"`)
  }
  if (licenseText === null) {
    report('unresolved', name, '既没有许可证文件，package.json 也没有 license 字段')
    return
  }
  addEntry(name, version, licenseText, 'renderer')
}

function collectCargoPackages() {
  const local = join(ROOT, '.cache', 'cargo')
  const cargo = join(local, 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo')
  const env = { ...process.env }
  if (exists(cargo)) {
    env.CARGO_HOME = local
    env.RUSTUP_HOME = join(ROOT, '.cache', 'rustup')
    const path = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH'
    env[path] = join(local, 'bin') + delimiter + env[path]
  }
  const targets = ['x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu', 'x86_64-apple-darwin', 'aarch64-apple-darwin']
  const metadata = JSON.parse(execFileSync(exists(cargo) ? cargo : 'cargo', [
    'metadata', '--locked', '--format-version', '1', '--manifest-path', 'src-tauri/Cargo.toml',
    '--features', 'custom-protocol', ...targets.flatMap(target => ['--filter-platform', target]),
  ], { env, cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
  const packages = new Map(metadata.packages.map(pkg => [pkg.id, pkg]))
  const nodes = new Map(metadata.resolve.nodes.map(node => [node.id, node]))
  const queue = new Set([metadata.resolve.root])
  for (const id of queue) {
    const pkg = packages.get(id)
    if (pkg.targets.some(target => target.kind.includes('proc-macro'))) continue
    for (const edge of nodes.get(id).deps) {
      if (edge.dep_kinds.some(kind => kind.kind === null)) queue.add(edge.pkg)
    }
    if (!pkg.source) continue
    const directory = dirname(pkg.manifest_path)
    const files = readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && isLicenseName(entry.name))
      .map(entry => entry.name).sort()
    if (pkg.license_file && !files.includes(pkg.license_file)) files.push(pkg.license_file)
    const texts = files.map(file => readText(join(directory, file))).filter(Boolean)
    const name = 'Rust crate ' + pkg.name
    if (!texts.length && !pkg.license) {
      report('unresolved', name, 'Missing crate license')
      continue
    }
    if (!texts.length) report('manifest', name, pkg.license)
    addEntry(name, pkg.version, [pkg.license, ...texts].filter(Boolean).join('\n\n'), 'platform')
  }
}

function collectPlatformRuntime() {
  collectCargoPackages()
  const ffmpeg = join(ROOT, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  const license = readText(ffmpeg + '.LICENSE')
  const release = JSON.parse(readFileSync(join(dirname(ffmpeg), 'package.json'), 'utf8'))['ffmpeg-static']['binary-release-tag']
  if (!license || !release) report('unresolved', 'FFmpeg', 'Missing packaged FFmpeg license or release')
  else addEntry('FFmpeg', release, license, 'platform')

  // Windows distributes the browser host with the PyInstaller bootloader.
  if (process.platform !== 'win32') return
  const pyinstallerDist = readDistInfo('pyinstaller', PYINSTALLER_SITE_PACKAGES)
  const pyinstallerMetadata = pyinstallerDist ? readText(join(pyinstallerDist.dir, 'METADATA')) : null
  const pyinstallerVersion = pyinstallerMetadata?.match(/^Version:\s*(.+)$/m)?.[1]?.trim()
  if (pyinstallerVersion === '6.21.0') {
    addEntry('PyInstaller', pyinstallerVersion, PYINSTALLER_LICENSE, 'platform')
    report('embedded', `PyInstaller ${pyinstallerVersion}`, 'COPYING.txt 正文内嵌，取自 https://raw.githubusercontent.com/pyinstaller/pyinstaller/v6.21.0/COPYING.txt（wheel 内不带许可证文件）')
  } else {
    report('unresolved', 'PyInstaller', 'Verify the browser host bootloader version against the embedded PyInstaller 6.21.0 license')
  }
}

function runtimePackages() {
  const read = path => JSON.parse(readFileSync(join(ROOT, path), 'utf8'))
  const targets = [
    {
      ...read('build/runtime-recipes.json'),
      ...read('build/runtime-catalog.json'),
      onnx: read('src/shared/onnx-runtime-wheels.json'),
      crisp: [...read('src/shared/crisp-runtime-wheels.json'), { version: '0.8.43' }],
    },
    ...Object.values(read('src/shared/runtime-platforms.json')),
  ]
  const packages = new Set()
  for (const target of targets) {
    for (const entry of target.packages) {
      addEntry('llama.cpp', entry.version, LLAMA_CPP_LICENSE, 'platform')
    }
    for (const entry of target.crisp) packages.add('crispasr==' + entry.version)
    for (const recipe of target.recipes) {
      for (const requirement of recipe.requirements) packages.add(requirement)
    }
    for (const part of [...target.onnx, ...target.recipes.flatMap(item => [item.wheel, ...item.companions])]) {
      const [pkg, version] = part.filename.split('-')
      packages.add(pkg.replaceAll('_', '-') + '==' + version.split('+')[0])
    }
  }
  return [...packages].sort()
}

// Direct runtime pins are downloaded separately. Keep reviewed license metadata
// from https://pypi.org/pypi/{name}/{version}/json and the corresponding wheels.
// A new version must be reviewed before a notice can be generated.
const runtimeLicenses = new Map([
  [[
    'accelerate==1.1.1', 'accelerate==1.15.0', 'compressed-tensors==0.19.0',
    'sentencepiece==0.2.1', 'transformers==4.46.3', 'transformers==5.17.0',
  ], APACHE_2_0],
  [['bitsandbytes==0.45.5', 'bitsandbytes==0.50.2'], "MIT License\n\nCopyright (c) Facebook, Inc. and its affiliates.\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE."],
  [['crispasr==0.8.43', 'crispasr==0.8.54', 'crispasr==0.8.55'], LLAMA_CPP_LICENSE],
  [['funasr==1.4.16'], "MIT License\nCopyright (c) 2025 FunASR\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in\nall copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN\nTHE SOFTWARE."],
  [['librosa==0.11.0'], "## ISC License\n\nCopyright (c) 2013--2023, librosa development team.\n\nPermission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted, provided that the above\ncopyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\" AND THE AUTHOR DISCLAIMS ALL WARRANTIES\nWITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF\nMERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR\nANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES\nWHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN\nACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF\nOR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE."],
  [[
    'onnxruntime-directml==1.23.0', 'onnxruntime-directml==1.24.3',
    'onnxruntime-directml==1.24.4', 'onnxruntime-gpu==1.20.0', 'onnxruntime-gpu==1.20.1',
    'onnxruntime-gpu==1.28.0', 'onnxruntime-gpu==1.29.0', 'onnxruntime-gpu==1.31.1',
    'onnxruntime-gpu==1.32.0', 'onnxruntime-openvino==1.23.0', 'onnxruntime-openvino==1.24.1',
    'onnxruntime-qnn==1.24.3', 'onnxruntime-qnn==1.24.4', 'onnxruntime-webgpu==1.25.1',
    'onnxruntime-webgpu==1.27.0', 'onnxruntime==1.23.2', 'onnxruntime==1.31.1',
    'onnxruntime==1.32.0',
  ], "MIT License\n\nCopyright (c) Microsoft Corporation\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE."],
  [['torch-directml==0.2.4.dev240815', 'torch-directml==0.2.5.dev240914'], "MIT"],
  [[
    'torch==2.10.0', 'torch==2.11.0', 'torch==2.12.0', 'torch==2.12.1',
    'torch==2.2.2', 'torch==2.3.1', 'torch==2.4.0', 'torch==2.4.1',
    'torch==2.5.0', 'torch==2.5.1', 'torch==2.6.0', 'torch==2.7.0',
    'torch==2.7.1', 'torch==2.8.0', 'torch==2.9.0', 'torch==2.9.1',
  ], "BSD-3-Clause"],
  [['torch==2.13.0', 'torch==2.14.0', 'torch==2.14.1'], "Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-2-Clause AND BSD-3-Clause AND BSL-1.0 AND MIT"],
  [['torch==2.15.0'], "Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-2-Clause AND BSD-3-Clause AND BSL-1.0 AND ISC AND MIT AND Zlib"],
  [[
    'torchvision==0.17.2', 'torchvision==0.19.1', 'torchvision==0.24.1',
    'torchvision==0.25.0', 'torchvision==0.26.0', 'torchvision==0.27.0',
    'torchvision==0.27.1', 'torchvision==0.28.0', 'torchvision==0.29.1',
    'torchvision==0.29.2',
  ], "BSD"],
  [[
    'xformers==0.0.27', 'xformers==0.0.27.post2', 'xformers==0.0.28.post1',
    'xformers==0.0.28.post2', 'xformers==0.0.28.post3', 'xformers==0.0.29.post3',
    'xformers==0.0.30', 'xformers==0.0.31.post1', 'xformers==0.0.32.post2',
    'xformers==0.0.33', 'xformers==0.0.33.post2', 'xformers==0.0.35',
  ], "BSD License"],
].flatMap(([pins, text]) => pins.map(pin => [pin, text])))

function collectOptionalRuntimes() {
  const included = new Set([...entries.values()].filter(item => item.origin === 'python')
    .map(item => item.name.toLowerCase().replaceAll('_', '-') + '==' + item.version))
  for (const pin of runtimePackages()) {
    if (included.has(pin)) continue
    const text = runtimeLicenses.get(pin)
    const [name, version] = pin.split('==')
    if (!text) report('unresolved', pin, 'Review the license for this runtime recipe')
    else {
      if (!text.includes('\n')) report('manifest', pin, text)
      addEntry(name, version, text, 'python')
    }
  }
  const loader = [...entries.values()].find(entry => entry.name === 'espeakng-loader')
  if (loader) {
    const gpl = readText(join(ROOT, 'build/game-hook/licenses/LunaTranslator-GPL-3.0.txt'))
    if (!gpl) report('unresolved', 'eSpeak NG', 'Missing GPL-3.0 text')
    else addEntry('eSpeak NG', 'espeakng-loader ' + loader.version, gpl, 'python')
  }
}

function collectGameHook() {
  const directory = join(ROOT, 'build', 'game-hook')
  const manifestText = readText(join(directory, 'manifest.json'))
  if (manifestText === null) {
    report('unresolved', 'LunaHook', 'build/game-hook/manifest.json is missing')
    return
  }
  const hookManifest = JSON.parse(manifestText)
  for (const [name, version, file] of [
    ['LunaHook', hookManifest.revision, 'LunaTranslator-GPL-3.0.txt'],
    ['MinHook', hookManifest.minhookRevision, 'MinHook-BSD.txt'],
    ['uchardet', hookManifest.uchardetRevision, 'uchardet-MPL-1.1.txt'],
  ]) {
    const license = readText(join(directory, 'licenses', file))
    if (!version || license === null) report('unresolved', name, 'packaged game-hook version or license is missing')
    else addEntry(name, version, license, 'platform')
  }
}

// ---------------------------------------------------------------------------
// 树 3：Python 引擎运行时闭包
// ---------------------------------------------------------------------------

function readDistInfo(name, sitePackages = SITE_PACKAGES) {
  const wanted = name.toLowerCase().replace(/[-_.]+/g, '-')
  let entries
  try {
    entries = readdirSync(sitePackages, { withFileTypes: true })
  } catch {
    report('unresolved', name, `.venv/Lib/site-packages 不可读：${SITE_PACKAGES}`)
    return null
  }
  for (const entry of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!entry.isDirectory() || !entry.name.endsWith('.dist-info')) continue
    const dir = join(sitePackages, entry.name)
    const metadata = readText(join(dir, 'METADATA'))
    const declared = metadata?.match(/^Name:\s*(.+)$/m)?.[1]?.trim().toLowerCase().replace(/[-_.]+/g, '-')
    if (declared === wanted) {
      return { dir, name: entry.name }
    }
  }
  return null
}

// Read the same wheel list used by the component installer. Optional wheels are
// installed with --no-deps, so traversing their Requires-Dist includes unused tools.
function componentNotices() {
  const result = execFileSync(PYTHON, ['-I', '-B', '-c', String.raw`
from concurrent.futures import ThreadPoolExecutor
from email.parser import BytesParser
import hashlib
import json
from pathlib import Path
import platform
import re
import sys
from urllib.request import urlopen
from zipfile import ZipFile
from nola_translator_engine.optional_components import COMPONENTS

cache = Path(".cache/notices")
cache.mkdir(exist_ok=True, parents=True)

def read_wheel(entry):
    path, size, sha = entry
    filename = Path(path).name
    file = cache / filename
    for base in (Path("artifacts/tts-wheels"), cache):
        candidate = base / filename
        if candidate.is_file():
            file = candidate
            break
    if not file.exists():
        with urlopen("https://files.pythonhosted.org/packages/" + path, timeout=120) as response:
            data = response.read(size + 1)
        if len(data) != size or hashlib.sha256(data).hexdigest() != sha:
            raise ValueError("Component wheel failed SHA-256 verification: " + filename)
        file.write_bytes(data)
    with file.open("rb") as stream:
        if file.stat().st_size != size or hashlib.file_digest(stream, "sha256").hexdigest() != sha:
            raise ValueError("Component wheel failed SHA-256 verification: " + filename)
    with ZipFile(file) as wheel:
        meta = BytesParser().parsebytes(wheel.read(next(p for p in wheel.namelist() if p.endswith(".dist-info/METADATA"))))
        licenses = []
        for p in sorted(wheel.namelist()):
            if re.search(r"(^|/)(licen[cs]e|copying|notice)([._-][^/]*)?$", p, re.I):
                text = wheel.read(p).decode("utf-8-sig").replace("\r\n", "\n").strip()
                if text and text not in licenses:
                    licenses.append(text)
        return [meta["Name"], meta["Version"], "\n\n".join(licenses), meta["License-Expression"] or meta["License"]]

with ThreadPoolExecutor(max_workers=4) as pool:
    wheels = sorted({wheel for component in COMPONENTS.values() for wheel in component.wheels})
    print(json.dumps([platform.python_version(), list(pool.map(read_wheel, wheels))]))
`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const [version, wheels] = JSON.parse(result)
  for (const [name, release, body, license] of wheels) {
    const fallback = UPSTREAM_LICENSES.get(name)
    const text = body || fallback?.text || license
    if (!text?.trim()) report('unresolved', name, 'Missing optional component license')
    else {
      if (!body) report(fallback ? 'embedded' : 'manifest', name, fallback?.url || license)
      addEntry(name, release, text.replace(/[\t ]+$/gm, ''), 'python')
    }
  }
  return version
}

function collectPythonTree() {
  const baseSitePackages = join(CPYTHON_ENGINE_DIR, process.platform === 'win32' ? 'Lib' : 'lib/python3.12', 'site-packages')
  for (const file of ['optional_components.py', 'component-wheels.json']) {
    const installed = readText(join(baseSitePackages, 'nola_translator_engine', file))
    if (!installed || installed !== readText(join(ROOT, 'engine', 'nola_translator_engine', file))) {
      throw new Error('Rebuild the Tauri Python runtime. The packaged ' + file + ' is out of date.')
    }
  }
  const manifest = JSON.parse(readFileSync(join(CPYTHON_ENGINE_DIR, 'runtime-base.json'), 'utf8'))
  const cpythonVersion = componentNotices()
  const required = new Set(manifest.dependencies.map(dep => dep.toLowerCase().replaceAll('_', '-')))
  for (const entry of readdirSync(baseSitePackages, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.endsWith('.dist-info')) continue
    const distInfo = { name: entry.name, dir: join(baseSitePackages, entry.name) }
    const name = entry.name
    const metadataText = readText(join(distInfo.dir, 'METADATA'))
    if (metadataText === null) {
      report('unresolved', name, `${distInfo.name}/METADATA 不可读`)
      continue
    }
    const metadata = metadataText.split(/\r?\n\r?\n/)[0]

    const declaredName = (metadata.match(/^Name:\s*(.+)$/m)?.[1] ?? name).trim()
    const packageName = declaredName
    const packageDirectory = baseSitePackages
    const version = (metadata.match(/^Version:\s*(.+)$/m)?.[1] ?? '').trim()
    if (!version) {
      report('unresolved', name, `${distInfo.name}/METADATA 里没有 Version 字段`)
      continue
    }
    required.delete(declaredName.toLowerCase().replaceAll('_', '-') + '==' + version)

    let licenseText = null
    const licenseField = (metadata.match(/^License-Expression:\s*(.+)$/m)?.[1]
      ?? metadata.match(/^License:\s*(.+)$/m)?.[1] ?? '').trim()
    const licenseFiles = [...metadata.matchAll(/^License-File:\s*(.+)$/gm)].map((match) => match[1].trim())

    const licenseIndexText = readText(join(distInfo.dir, 'licenses', 'original-paths.json'))
    const licenseIndex = licenseIndexText ? JSON.parse(licenseIndexText) : {}
    const licenseTexts = []
    for (const relative of licenseFiles) {
      // License-File 允许登记非许可证文件（若干包把 AUTHORS/COPYING 也登记进去）。
      // 贡献者名单不是许可证条款，拿它当正文会让输出丢掉真正的授权条件。
      if (/^(AUTHORS?|CONTRIBUTORS?|THANKS?|CODEOWNERS)/i.test(relative)) {
        continue
      }
      // 同一个 License-File 在四种布局下都可能出现：PEP 639 的 licenses/ 子目录、
      // dist-info 根（老 wheel）、包目录本身，以及 flatten 之后的散落路径。
      const flattened = Object.entries(licenseIndex).find(([, original]) => original === relative)?.[0]
      for (const candidate of [
        ...(flattened ? [join(distInfo.dir, 'licenses', flattened)] : []),
        join(distInfo.dir, 'licenses', relative),
        join(distInfo.dir, relative),
        join(packageDirectory, relative),
        join(packageDirectory, packageName, relative),
      ]) {
        const content = readText(candidate)
        if (content !== null && !content.includes('.. literalinclude::')) {
          licenseTexts.push(`${relative}\n\n${content}`)
          break
        }
      }
    }
    if (licenseTexts.length > 0) licenseText = licenseTexts.join('\n\n---\n\n')

    // 并非每个 wheel 都在 METADATA 里登记 License-File（httpx / RapidFuzz / soxr 就没有），
    // 所以还要在 dist-info 根、dist-info/licenses/ 与包目录里直接找。
    if (licenseText === null) {
      for (const directory of [
        distInfo.dir,
        join(distInfo.dir, 'licenses'),
        join(packageDirectory, packageName),
        join(packageDirectory, packageName, 'licenses'),
      ]) {
        const found = findLicenseFile(directory, [
          (file) => file === 'LICENSE',
          (file) => file === 'LICENSE.md',
          (file) => file === 'LICENSE.txt',
          (file) => /^LICEN[CS]E$/i.test(file),
          (file) => /^COPYING/i.test(file),
        ])
        const content = found ? readText(found.path) : null
        if (content !== null) {
          licenseText = content
          break
        }
      }
    }

    // 包内没有任何许可证文件时，先查上游常量表，再退化到 METADATA 的标识符。
    if (licenseText === null) {
      const upstream = UPSTREAM_LICENSES.get(declaredName)
      if (upstream) {
        licenseText = upstream.text
        report('embedded', declaredName, `正文内嵌，取自 ${upstream.url}（分发包内无许可证文件）`)
      }
    }

    if (licenseText === null) {
      report('manifest', declaredName, `包内没有可用的许可证文件，退化到 METADATA 的 License 字段 "${licenseField || '(缺失)'}"`)
      licenseText = licenseField
    }
    if (!licenseText?.trim()) {
      report('unresolved', declaredName, '既没有许可证文件，METADATA 也没有 License / License-Expression 字段')
      continue
    }

    addEntry(declaredName, version, licenseText, 'python')
  }
  for (const pin of required) report('unresolved', pin, 'Missing from the packaged Python runtime')
  const license = ['LICENSE_PYTHON.txt', 'LICENSE.txt', 'LICENSE']
    .map(file => readText(join(CPYTHON_ENGINE_DIR, file))).find(Boolean)
  if (!license) report('unresolved', 'CPython', 'Missing license in the packaged Python runtime')
  else addEntry('CPython', cpythonVersion, license, 'python')
  const recognition = join(baseSitePackages, 'nola_translator_engine', 'recognition')
  const speaker = JSON.parse(readFileSync(join(recognition, 'speaker_campplus.json'), 'utf8'))
  for (const [name, file, version] of [
    [speaker.model, speaker.license_file, speaker.source_revision],
    ['Silero VAD', 'silero_vad.LICENSE', 'ONNX'],
  ]) {
    const text = readText(join(recognition, file))
    if (text) addEntry(name, version, text, 'python')
    else report('unresolved', name, 'Missing license for bundled model')
  }
  collectOptionalRuntimes()
}

// ---------------------------------------------------------------------------

await collectRendererTree()
const tweakcnLicense = readText(join(ROOT, 'assets', 'licenses', 'tweakcn-Apache-2.0.txt'))
if (tweakcnLicense === null) {
  report('unresolved', 'tweakcn theme presets', 'assets/licenses/tweakcn-Apache-2.0.txt is missing')
} else {
  addEntry('tweakcn theme presets', '26028ebcc1229f1b8e6f3f41220538a9faedc541', tweakcnLicense.trimEnd(), 'platform')
}
if (!CHECK_RENDERER) collectPlatformRuntime()
if (!CHECK_RENDERER) collectGameHook()
if (!CHECK_RENDERER) collectPythonTree()

// 字母序；`@` 前缀的包按原样参与排序。同名同版本已按 name+version 去重，
// 排序键再补上 origin 与首行正文，保证任何输入顺序下输出都稳定。
const sorted = [...entries.values()].sort((a, b) => {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1
  if (a.version !== b.version) return a.version < b.version ? -1 : 1
  if (a.origin !== b.origin) return a.origin < b.origin ? -1 : 1
  if (a.licenseText !== b.licenseText) return a.licenseText < b.licenseText ? -1 : 1
  return 0
})

const HEADER = 'THE FOLLOWING SETS FORTH ATTRIBUTION NOTICES FOR THIRD PARTY SOFTWARE THAT MAY BE CONTAINED IN PORTIONS OF THIS PRODUCT'

const blocks = sorted.map((entry) => [
  `The following software may be included in this product: ${entry.name} (${entry.version})`,
  'This software contains the following license and notice below:',
  '',
  entry.licenseText,
].join('\n'))

const javascriptEntries = sorted.filter(entry => entry.origin === 'renderer').map(entry => `${entry.name}@${entry.version}`)
const document = `${HEADER}\n\n${blocks.join('\n---\n\n').trimEnd()}\n`
const javascriptSnapshot = `${JSON.stringify(javascriptEntries, null, 2)}\n`

const counts = { renderer: 0, platform: 0, python: 0 }
for (const entry of sorted) counts[entry.origin] += 1

const lineCount = document.split('\n').length - 1
const regenerated = sorted.map((entry) => `${entry.name}@${entry.version}`)

/**
 * Entry identities as written in an existing notice file, so `--check` can name the packages
 * that moved rather than only reporting that the bytes differ.
 */
const readEntryIdentities = (text) =>
  [...text.matchAll(/^The following software may be included in this product: (.+?) \((.+?)\)\r?$/gm)]
    .map((match) => `${match[1]}@${match[2]}`)

const reportSections = [
  '',
  'Unresolved (no license text found):',
  ...(unresolved.length > 0 ? unresolved.map((line) => `  - ${line}`) : ['  (none)']),
  '',
  'Fell back to a manifest license identifier:',
  ...(manifestFallbacks.length > 0 ? manifestFallbacks.map((line) => `  - ${line}`) : ['  (none)']),
  '',
  'Embedded constant license text:',
  ...(embeddedTexts.length > 0 ? embeddedTexts.map((line) => `  - ${line}`) : ['  (none)']),
  '',
  'Excluded from the notice:',
  ...(excluded.length > 0 ? excluded.map((line) => `  - ${line}`) : ['  (none)']),
  '',
]

// Missing runtime metadata must never turn a partial collection into a valid notice.
if (unresolved.length > 0) {
  process.stderr.write([
    'INCOMPLETE: dependency licenses could not be fully collected; the existing notice was not changed.',
    'Restore the release Python environment and dependency metadata before regenerating notices.',
    ...reportSections,
  ].join('\n'))
  process.exit(1)
}

if (CHECK_ONLY) {
  const current = readText(OUTPUT)
  const snapshotMatches = readText(JS_SNAPSHOT) === javascriptSnapshot
  if (snapshotMatches && (CHECK_RENDERER ? current && blocks.every(block => current.includes(block.trimEnd() + '\n')) : current === document)) {
    process.stdout.write([
      `OK ${OUTPUT} matches the current dependencies`,
      `  bytes: ${Buffer.byteLength(document, 'utf8')}, lines: ${lineCount}, entries: ${sorted.length}`,
      ...reportSections,
    ].join('\n'))
    process.exit(0)
  }

  if (CHECK_RENDERER) {
    process.stderr.write('STALE JavaScript or platform notices. Run `npm run gen:notices` with the complete release Python environment.\n')
    process.exit(1)
  }

  const currentIdentities = current === null ? [] : readEntryIdentities(current)
  const known = new Set(currentIdentities)
  const wanted = new Set(regenerated)
  const added = regenerated.filter((key) => !known.has(key))
  const removed = currentIdentities.filter((key) => !wanted.has(key))

  process.stdout.write([
    `STALE ${OUTPUT} does not match the current dependencies`,
    current === null
      ? '  the file does not exist'
      : `  on disk: ${Buffer.byteLength(current, 'utf8')} bytes, ${currentIdentities.length} entries` +
        ` / regenerated: ${Buffer.byteLength(document, 'utf8')} bytes, ${sorted.length} entries`,
    ...(added.length > 0 ? ['', `Added (${added.length}):`, ...added.map((key) => `  + ${key}`)] : []),
    ...(removed.length > 0 ? ['', `Removed (${removed.length}):`, ...removed.map((key) => `  - ${key}`)] : []),
    added.length === 0 && removed.length === 0
      ? ['', 'Entry identities match, so the difference is inside license texts or their formatting.']
      : [],
    '',
    'Run `npm run gen:notices` and commit the result.',
    ...reportSections,
  ].join('\n'))
  process.exit(1)
}

writeFileSync(OUTPUT, document, 'utf8')
writeFileSync(JS_SNAPSHOT, javascriptSnapshot, 'utf8')

process.stdout.write([
  `Wrote ${OUTPUT}`,
  `  bytes: ${Buffer.byteLength(document, 'utf8')}, lines: ${lineCount}, entries: ${sorted.length}`,
  `  renderer JS: ${counts.renderer}, platform runtime: ${counts.platform}, Python engine: ${counts.python}`,
  ...reportSections,
].join('\n'))
